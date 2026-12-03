"use client";
/*
 * Tujuan: Bagian "Kerjakan Dome" di layar Robot Heinz: robot mengerjakan kredit -> alokasi -> approve -> load plan -> pick list ->
 *   pick slip -> konfirmasi pick list -> despatch (lib/dome651-proses). Layar hanya menampilkan hasil + galatnya (seperti Kino) dan
 *   pengaturan: saklar, jam putaran penuh, jalankan sekarang, uji tanpa menyimpan.
 * Caller: RobotHeinz.tsx (data dari /api/principal-order/dome/robot, kunci `proses`).
 * Dependensi: /api/principal-order/dome/robot, components/fiori.
 * Main Functions: ProsesDome. Side Effects: POST proses-atur; "Jalankan sekarang" MENULIS DI DOME (satu putaran 1–8).
 */
import { useState } from "react";
import { FlaskConical, Play, Power } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";

type Langkah = { kode: string; judul: string; dokumen: string[]; tolak?: string[]; catatan?: string; galat?: string };
type Putaran = { waktu: string; slot: string | null; semua: boolean; kering: boolean; langkah: Langkah[]; berhenti?: string };
export type DataProses = {
    atur: { aktif: boolean; jam: string[]; oleh: string; diperbarui: string; slotSelesai?: string };
    terakhir: Putaran | null; riwayat: Putaran[];
};

const API = "/api/principal-order/dome/robot";
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";
const jenis = (p: Putaran) => p.kering ? "uji tanpa menyimpan" : p.slot ? `jadwal ${p.slot.slice(11)}` : p.semua ? "dijalankan dari layar" : "gudang";
/** Satu putaran sebagai satu kalimat: sebab berhenti, atau jumlah yang dikerjakan per langkah. */
const ringkas = (p: Putaran) => {
    const kerja = p.langkah.filter((l) => l.dokumen.length || l.tolak?.length)
        .map((l) => `${l.judul} ${l.dokumen.length}${l.tolak?.length ? ` (tolak ${l.tolak.length})` : ""}`);
    return [p.berhenti ? `Berhenti di ${p.langkah.at(-1)?.judul ?? "awal"}: ${p.berhenti}` : "", ...kerja].filter(Boolean).join(" · ") || "Tidak ada yang menunggu";
};

async function kirim(body: Record<string, unknown>): Promise<string | null> {
    try {
        const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? null : (j.error || `HTTP ${r.status}`);
    } catch {
        return "Server tidak dapat dihubungi";
    }
}

export default function ProsesDome({ data, bolehUbah, onBerubah }: { data: DataProses; bolehUbah: boolean; onBerubah: () => void }) {
    const [sibuk, setSibuk] = useState<string | null>(null);
    const [galat, setGalat] = useState<string | null>(null);
    const [ubahJam, setUbahJam] = useState<string | null>(null);
    const { atur, terakhir: t } = data;

    const aksi = async (nama: string, body: Record<string, unknown>) => {
        setSibuk(nama); setGalat(null);
        const pesan = await kirim(body);
        setSibuk(null);
        if (pesan) setGalat(pesan); else if (nama === "jam") setUbahJam(null);
        onBerubah();
    };
    const tunggu = sibuk ? "Robot sedang bekerja" : undefined;

    return (
        <Section title="Kerjakan Dome" subtitle="cek kredit sampai despatch, lalu invoice-nya diambil robot faktur di bawah"
            actions={<StatusBadge tone={atur.aktif ? "pos" : "neu"}>{atur.aktif ? "Aktif" : "Mati"}</StatusBadge>}>
            <div className="fi-sect-in" style={{ display: "grid", gap: "var(--stack)" }}>
                {galat && <MessageStrip tone="neg" title="Belum berhasil." onClose={() => setGalat(null)}>{galat}</MessageStrip>}
                {t?.berhenti && (
                    <MessageStrip tone="neg" title={`Putaran ${jam(t.waktu)} berhenti di ${t.langkah.at(-1)?.judul ?? "awal"}.`}>
                        {t.berhenti} Langkah sesudahnya belum dikerjakan; robot mencoba lagi putaran berikutnya.
                    </MessageStrip>
                )}
                <KeyValues align="start" items={[
                    ["Status", atur.aktif ? `Aktif${atur.oleh ? ` (diatur ${atur.oleh}, ${jam(atur.diperbarui)})` : ""}` : "Mati: robot tidak menekan apa pun di Dome"],
                    ["Putaran penuh", `${atur.jam.join(", ")} WITA: cek kredit, alokasi, approve (di bawah Rp75.000 ditolak), satu load plan untuk semua SO`],
                    ["Gudang", "tiap 10 menit saat aktif: pick list konsolidasi, konfirmasi pick slip & pick list (invoice terbit), despatch"],
                    ["Putaran terakhir", t ? `${jam(t.waktu)} · ${jenis(t)} · ${ringkas(t)}` : "belum pernah"],
                ]} />
                {bolehUbah && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                        <Button variant={atur.aktif ? "secondary" : "primary"} icon={<Power className="fi-icon" aria-hidden />} busy={sibuk === "aktif"} disabledReason={tunggu}
                            onClick={() => void aksi("aktif", { aksi: "proses-atur", aktif: !atur.aktif })}>{atur.aktif ? "Hentikan robot Dome" : "Aktifkan robot Dome"}</Button>
                        <Button icon={<Play className="fi-icon" aria-hidden />} busy={sibuk === "jalankan"} disabledReason={tunggu}
                            onClick={() => void aksi("jalankan", { aksi: "proses-jalankan" })}>Jalankan sekarang</Button>
                        <Button variant="tertiary" icon={<FlaskConical className="fi-icon" aria-hidden />} busy={sibuk === "uji"} disabledReason={tunggu}
                            onClick={() => void aksi("uji", { aksi: "proses-jalankan", kering: true })}>Uji tanpa menyimpan</Button>
                        {ubahJam === null && <Button variant="tertiary" disabledReason={tunggu} onClick={() => setUbahJam(atur.jam.join(", "))}>Ubah jam</Button>}
                    </div>
                )}
                {bolehUbah && ubahJam !== null && (
                    <form onSubmit={(e) => { e.preventDefault(); void aksi("jam", { aksi: "proses-atur", jam: ubahJam }); }} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
                        <FormField label="Jam putaran penuh (WITA)" help="HH:MM antara 07:00 dan 21:59, pisahkan dengan koma">
                            {(a) => <input {...a} className="fi-input" value={ubahJam} onChange={(e) => setUbahJam(e.target.value)} />}
                        </FormField>
                        <Button type="submit" variant="primary" busy={sibuk === "jam"} disabledReason={tunggu}>Simpan jam</Button>
                        <Button variant="tertiary" onClick={() => setUbahJam(null)} disabled={Boolean(sibuk)}>Batal</Button>
                    </form>
                )}
                {t && (
                    <ResponsiveTable<Langkah>
                        title={`Putaran ${jam(t.waktu)} · ${jenis(t)}`} count={t.langkah.length}
                        columns={[
                            { key: "judul", header: "Langkah", cell: (r) => r.judul },
                            { key: "jumlah", header: t.kering ? "Akan dikerjakan" : "Dikerjakan", align: "end",
                                cell: (r) => r.galat ? <StatusBadge tone="neg">galat</StatusBadge> : <span className="fi-tnum">{r.dokumen.length}</span> },
                            { key: "rincian", header: "Rincian", cell: (r) => <span className="fi-small">{rincian(r)}</span> },
                        ]}
                        rows={t.langkah} rowKey={(r) => r.kode}
                        mobileItem={(r) => <ListItem doc={r.judul} meta={rincian(r)} amount={r.galat ? "galat" : String(r.dokumen.length)} />}
                        empty={{ title: "Tidak ada langkah dijalankan" }}
                    />
                )}
                <ResponsiveTable<Putaran>
                    title="Riwayat robot Dome" count={data.riwayat.length}
                    columns={[
                        { key: "waktu", header: "Waktu", cell: (r) => <span className="fi-tnum">{jam(r.waktu)}</span> },
                        { key: "jenis", header: "Jenis", secondary: true, cell: jenis },
                        { key: "hasil", header: "Hasil", cell: ringkas },
                    ]}
                    rows={data.riwayat} rowKey={(r) => r.waktu}
                    mobileItem={(r) => <ListItem doc={jam(r.waktu)} meta={`${jenis(r)} · ${ringkas(r)}`} />}
                    empty={{ title: "Robot Dome belum pernah berjalan", message: "Tekan Uji tanpa menyimpan untuk melihat apa yang akan dikerjakan, lalu Aktifkan." }}
                />
            </div>
        </Section>
    );
}

/** Rincian satu langkah: galat lebih dulu, lalu dokumen, yang ditolak, dan catatan. */
function rincian(l: Langkah) {
    const daftar = (isi: string[]) => isi.length > 8 ? `${isi.slice(0, 8).join(", ")} +${isi.length - 8}` : isi.join(", ");
    return [l.galat, l.dokumen.length ? daftar(l.dokumen) : "", l.tolak?.length ? `Ditolak: ${daftar(l.tolak)}` : "", l.catatan ?? ""].filter(Boolean).join(" · ") || "-";
}
