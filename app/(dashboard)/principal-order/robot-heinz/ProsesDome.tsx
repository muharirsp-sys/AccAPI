"use client";
/*
 * Tujuan: Bagian "Kerjakan Dome" di layar Robot Heinz: robot mengerjakan kredit -> alokasi -> approve -> load plan -> pick list ->
 *   pick slip -> konfirmasi pick list -> despatch (lib/dome651-proses). Layar hanya menampilkan hasil + galatnya (seperti Kino) dan
 *   pengaturan: saklar, jam putaran penuh, jalankan sekarang, uji tanpa menyimpan, lanjutkan sesudah macet.
 * Caller: RobotHeinz.tsx (data dari /api/principal-order/dome/robot, kunci `proses` + `bolehRobot`).
 * Dependensi: /api/principal-order/dome/robot, components/fiori, ../bersama (tulis), ./kabar.
 * Main Functions: ProsesDome. Side Effects: POST proses-uji (baca saja); proses-atur / proses-jalankan / proses-lanjut (izin
 *   order.robot_dome, lewat dialog konfirmasi) MENULIS DI DOME atau mengizinkan robot menulis.
 */
import { useState } from "react";
import { FlaskConical, Play, Power } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { TidakPasti, tulis } from "../bersama";
import { kabarGagal, type Kabar } from "./kabar";

type Langkah = { kode: string; judul: string; dokumen: string[]; tolak?: string[]; catatan?: string; galat?: string };
type Putaran = { waktu: string; slot: string | null; semua: boolean; kering: boolean; langkah: Langkah[]; berhenti?: string; macet?: string };
export type DataProses = {
    atur: { aktif: boolean; jam: string[]; oleh: string; diperbarui: string; slotSelesai?: string; macet?: { waktu: string; pesan: string } };
    berikut: string | null; terakhir: Putaran | null; riwayat: Putaran[];
};

const API = "/api/principal-order/dome/robot";
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";
const jenis = (p: Putaran) => p.kering ? "uji tanpa menyimpan" : p.slot ? `jadwal ${p.slot.slice(11)}` : p.semua ? "dijalankan dari layar" : "gudang";
/** Satu putaran sebagai satu kalimat: sebab berhenti, atau jumlah yang dikerjakan per langkah. */
const ringkas = (p: Putaran) => {
    const kerja = p.langkah.filter((l) => l.dokumen.length || l.tolak?.length)
        .map((l) => `${l.judul} ${l.dokumen.length}${l.tolak?.length ? ` (tolak ${l.tolak.length})` : ""}`);
    return [p.macet ? `MACET: ${p.macet}` : p.berhenti ? `Berhenti: ${p.berhenti}` : "", ...kerja].filter(Boolean).join(" · ") || "Tidak ada yang menunggu";
};

const kirim = (body: Record<string, unknown>) => tulis(API, { body, gagal: "Permintaan ditolak robot Dome" });

type Dialog = "aktif" | "jalankan" | "lanjut" | null;

export default function ProsesDome({ data, bolehUbah, bolehRobot, onBerubah }: { data: DataProses; bolehUbah: boolean; bolehRobot: boolean; onBerubah: () => void }) {
    const [sibuk, setSibuk] = useState<string | null>(null);
    const [galat, setGalat] = useState<Kabar | null>(null);
    const [ubahJam, setUbahJam] = useState<string | null>(null);
    const [dialog, setDialog] = useState<Dialog>(null);
    const { atur, terakhir: t } = data;

    const aksi = async (nama: string, body: Record<string, unknown>) => {
        setSibuk(nama); setGalat(null);
        try {
            await kirim(body);
            if (nama === "jam") setUbahJam(null);
        } catch (e) {
            setGalat(kabarGagal(e));
        }
        setSibuk(null);
        onBerubah();
    };
    /** Dari dialog: ditolak = tampil di dialog (dilempar); berhasil atau belum pasti = dialog ditutup supaya tidak langsung ditekan ulang. */
    const konfirmasi = async (body: Record<string, unknown>) => {
        setGalat(null);
        try { await kirim(body); setDialog(null); } catch (e) {
            if (!(e instanceof TidakPasti)) throw e;
            setGalat(kabarGagal(e)); setDialog(null);
        } finally { onBerubah(); }
    };
    const tunggu = sibuk ? "Robot sedang bekerja" : atur.macet ? "Robot Dome berhenti total; periksa lalu tekan Lanjutkan" : undefined;

    return (
        <Section title="Kerjakan Dome" subtitle="cek kredit sampai despatch, fakturnya diambil robot di bawah"
            actions={<StatusBadge tone={atur.macet ? "neg" : atur.aktif ? "pos" : "neu"}>{atur.macet ? "Berhenti total" : atur.aktif ? "Aktif" : "Mati"}</StatusBadge>}>
            <div className="fi-sect-in" style={{ display: "grid", gap: "var(--stack)" }}>
                {galat && <MessageStrip tone={galat.tone} title={galat.judul} onClose={() => setGalat(null)}>{galat.teks}</MessageStrip>}
                {atur.macet && (
                    <MessageStrip tone="neg" title={`Robot Dome berhenti total sejak ${jam(atur.macet.waktu)}.`}>
                        {atur.macet.pesan} Simpanan ke Dome tidak terbukti, jadi robot tidak mengulangnya sendiri. Periksa layar itu di Dome, selesaikan manual bila perlu, lalu tekan Lanjutkan.
                    </MessageStrip>
                )}
                {!atur.macet && t?.berhenti && (
                    <MessageStrip tone="neg" title={`Putaran ${jam(t.waktu)} berhenti sebelum selesai.`}>
                        {t.berhenti} Langkah yang tidak jalan dicoba lagi putaran berikutnya (layar Dome dibaca ulang dari awal).
                    </MessageStrip>
                )}
                <KeyValues align="start" items={[
                    ["Status", atur.macet ? "Berhenti total menunggu pemeriksaan" : atur.aktif ? `Aktif${atur.oleh ? ` (diatur ${atur.oleh}, ${jam(atur.diperbarui)})` : ""}` : "Mati: robot tidak menekan apa pun di Dome"],
                    ["Putaran penuh", `${atur.jam.join(", ")} WITA${data.berikut ? ` · berikutnya ${data.berikut}` : ""}: cek kredit, alokasi, approve (di bawah Rp75.000 ditolak), satu load plan untuk semua SO`],
                    ["Gudang", "tiap 10 menit saat aktif: pick list konsolidasi, konfirmasi pick slip & pick list (invoice terbit), despatch"],
                    ["Putaran terakhir", t ? `${jam(t.waktu)} · ${jenis(t)} · ${ringkas(t)}` : "belum pernah"],
                ]} />
                {(bolehUbah || bolehRobot) && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                        {bolehRobot && atur.macet && <Button variant="primary" onClick={() => setDialog("lanjut")} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}>Lanjutkan robot</Button>}
                        {bolehRobot && (atur.aktif
                            ? <Button icon={<Power className="fi-icon" aria-hidden />} busy={sibuk === "mati"} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}
                                onClick={() => void aksi("mati", { aksi: "proses-atur", aktif: false })}>Hentikan robot Dome</Button>
                            : <Button variant={atur.macet ? "secondary" : "primary"} icon={<Power className="fi-icon" aria-hidden />} disabled={Boolean(tunggu)} disabledReason={tunggu}
                                onClick={() => setDialog("aktif")}>Aktifkan robot Dome</Button>)}
                        {bolehRobot && <Button icon={<Play className="fi-icon" aria-hidden />} disabled={Boolean(tunggu)} disabledReason={tunggu} onClick={() => setDialog("jalankan")}>Jalankan sekarang</Button>}
                        {bolehUbah && <Button variant="tertiary" icon={<FlaskConical className="fi-icon" aria-hidden />} busy={sibuk === "uji"} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}
                            onClick={() => void aksi("uji", { aksi: "proses-uji" })}>Uji tanpa menyimpan</Button>}
                        {bolehRobot && ubahJam === null && <Button variant="tertiary" disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined} onClick={() => setUbahJam(atur.jam.join(", "))}>Ubah jam</Button>}
                    </div>
                )}
                {bolehRobot && ubahJam !== null && (
                    <form onSubmit={(e) => { e.preventDefault(); void aksi("jam", { aksi: "proses-atur", jam: ubahJam }); }} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
                        <FormField label="Jam putaran penuh (WITA)" help="HH:MM antara 07:00 dan 21:59, pisahkan dengan koma. Jam yang sudah lewat hari ini tidak dijalankan.">
                            {(a) => <input {...a} className="fi-input" value={ubahJam} onChange={(e) => setUbahJam(e.target.value)} />}
                        </FormField>
                        <Button type="submit" variant="primary" busy={sibuk === "jam"} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}>Simpan jam</Button>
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
            <ConfirmDialog open={dialog === "aktif"} onClose={() => setDialog(null)} tag="Robot Dome" title="Aktifkan robot yang menulis di Dome?"
                confirmLabel="Aktifkan robot" factsAlign="start"
                facts={[
                    ["Putaran penuh", `${atur.jam.join(", ")} WITA (jam yang sudah lewat hari ini tidak dijalankan)`],
                    ["Yang dikerjakan", "setujui semua kredit, Auto Allocate, approve (di bawah Rp75.000 ditolak), satu load plan, lalu pick list sampai despatch"],
                    ["Gudang", "tiap 10 menit, juga LP yang dimulai admin"],
                    ["Peralihan", "admin berhenti memproses Dome dan mengimpor Heinz manual"],
                ]}
                onConfirm={() => konfirmasi({ aksi: "proses-atur", aktif: true })} />
            <ConfirmDialog open={dialog === "jalankan"} onClose={() => setDialog(null)} tag="Robot Dome" title="Jalankan satu putaran penuh di Dome sekarang?"
                confirmLabel="Jalankan sekarang" factsAlign="start"
                description="Semua SO yang menunggu diproses dari cek kredit sampai despatch, dan invoice-nya terbit. Tidak bisa dibatalkan dari sini."
                facts={[["Saran", "tekan Uji tanpa menyimpan dulu untuk melihat daftarnya"], ["Lama", "beberapa menit; jangan tutup halaman"]]}
                onConfirm={() => konfirmasi({ aksi: "proses-jalankan" })} />
            <ConfirmDialog open={dialog === "lanjut"} onClose={() => setDialog(null)} tag="Robot Dome" title="Lanjutkan robot Dome?"
                confirmLabel="Sudah diperiksa, lanjutkan" factsAlign="start"
                description="Lanjutkan hanya bila layar Dome untuk simpanan yang tidak terbukti sudah diperiksa (dan dibereskan manual bila perlu)."
                facts={[["Simpanan", atur.macet?.pesan ?? "-"], ["Sejak", jam(atur.macet?.waktu)],
                    ["Sesudahnya", "gudang lanjut 10 menit lagi bila robot aktif; putaran penuh di jam berikutnya (Jalankan sekarang bila perlu segera)"]]}
                onConfirm={() => konfirmasi({ aksi: "proses-lanjut" })} />
        </Section>
    );
}

/** Rincian satu langkah: galat lebih dulu, lalu dokumen, yang ditolak, dan catatan. */
function rincian(l: Langkah) {
    const daftar = (isi: string[]) => isi.length > 8 ? `${isi.slice(0, 8).join(", ")} +${isi.length - 8}` : isi.join(", ");
    return [l.galat, l.dokumen.length ? daftar(l.dokumen) : "", l.tolak?.length ? `Ditolak: ${daftar(l.tolak)}` : "", l.catatan ?? ""].filter(Boolean).join(" · ") || "-";
}
