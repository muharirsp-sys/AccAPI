"use client";
/*
 * Tujuan: Bagian "Faktur ke Accurate" di layar Robot Heinz. Robot yang bekerja (ekspor invoice Dome -> Antrean Faktur -> Accurate,
 *   lib/heinz-robot); layar ini hanya menampilkan hasil + galatnya (seperti Kino: yang ditolak/tidak pasti dibuka di Antrean Faktur)
 *   dan pengaturan sekali: akun Accurate robot, pemetaan Heinz.xlsx, saklar kirim otomatis.
 * Caller: RobotHeinz.tsx. Dependensi: /api/principal-order/heinz, components/fiori, ../bersama (tulis), ./kabar.
 * Main Functions: FakturHeinz. Side Effects: POST pengaturan; "Kirim 1 faktur (uji)" / "Jalankan sekarang" menjalankan satu putaran.
 *   "Aktifkan kirim otomatis" dan "Kirim 1 faktur (uji)" membuat robot MENULIS FAKTUR DI ACCURATE, jadi lewat dialog konfirmasi.
 */
import { useRef, useState } from "react";
import Link from "next/link";
import { Play, Send } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { ConfirmDialog, useLoad, type Load } from "@/components/fiori/interactive";
import { tulis } from "../bersama";
import { kabarGagal, type Kabar } from "./kabar";

type Tahan = { invoiceNo: string; soNo: string; reason: string };
type Putaran = { waktu: string; diekspor: number; diantrekan: number; terkirim: number; tidakPasti: number; ditolak: number;
    ditahan: Tahan[]; galat: string[]; berhenti?: string; faktur?: { orderId: string; state: string; number?: string; error?: string }[] };
type Data = {
    peta: { barang: number; pelanggan: number; sales: number; diperbarui: string; oleh: string; berkas: string } | null;
    akun: { userId: string; nama: string; diperbarui: string; aktif: boolean; oleh: string } | null;
    terakhir: Putaran | null; riwayat: Putaran[]; mulai: string;
};

const API = "/api/principal-order/heinz";
const angka = (n: number) => n.toLocaleString("id-ID");
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";
const ringkas = (p: Putaran) => p.berhenti ? `Berhenti: ${p.berhenti}` : [
    `diambil ${p.diekspor}`, `masuk antrean ${p.diantrekan}`, `terkirim ${p.terkirim}`,
    p.ditolak ? `ditolak ${p.ditolak}` : "", p.tidakPasti ? `tidak pasti ${p.tidakPasti}` : "",
    p.ditahan.length ? `ditahan ${p.ditahan.length}` : "", p.galat.length ? `gagal ${p.galat.length}` : "",
].filter(Boolean).join(" · ");

async function muat(): Promise<Load<Data>> {
    try {
        const r = await fetch(API, { cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? { status: "siap", data: j as Data } : { status: "galat", error: j.error || `Server sedang bermasalah (HTTP ${r.status}). Coba lagi.` };
    } catch {
        return { status: "galat", error: "Server tidak dapat dihubungi" };
    }
}

export default function FakturHeinz({ bolehAntre }: { bolehAntre: boolean }) {
    const [data, muatUlang] = useLoad(muat);
    const [sibuk, setSibuk] = useState<string | null>(null);
    const [galat, setGalat] = useState<Kabar | null>(null);
    const [dialog, setDialog] = useState<"aktif" | "uji" | null>(null);
    const pilihPeta = useRef<HTMLInputElement>(null);
    const d = data.data;
    const t = d?.terakhir;

    const aksi = async (nama: string, body: FormData | Record<string, unknown>) => {
        setSibuk(nama); setGalat(null);
        try { await tulis(API, { body, gagal: "Permintaan ditolak robot faktur" }); } catch (e) { setGalat(kabarGagal(e)); }
        setSibuk(null);
        muatUlang();
    };
    /** Dialog tetap sibuk sampai robot menjawab, lalu ditutup; hasilnya (juga yang belum pasti) tampil di atas tombol. */
    const dariDialog = async (nama: string, body: Record<string, unknown>) => { await aksi(nama, body); setDialog(null); };
    const peta = (file: File | null) => {
        if (!file) return;
        const form = new FormData();
        form.append("file", file);
        void aksi("peta", form);
    };
    const tombol = (nama: string, label: string, laku: () => void, primer = false) => (
        <Button variant={primer ? "primary" : "secondary"} busy={sibuk === nama} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}
            icon={nama === "uji" || nama === "jalankan" ? <Play className="fi-icon" aria-hidden /> : nama === "aktif" ? <Send className="fi-icon" aria-hidden /> : undefined}
            onClick={laku}>{label}</Button>
    );

    return (
        <Section title="Faktur ke Accurate" subtitle={`robot mengambil invoice Dome sejak ${d?.mulai ?? "-"} dan mengirimnya ke Accurate`}
            actions={bolehAntre && d?.akun ? (d.akun.aktif ? tombol("jalankan", "Jalankan sekarang", () => void aksi("jalankan", { aksi: "jalankan" })) : tombol("uji", "Kirim 1 faktur (uji)", () => setDialog("uji"), true)) : undefined}>
            <div className="fi-sect-in" style={{ display: "grid", gap: "var(--stack)" }}>
                {galat && <MessageStrip tone={galat.tone} title={galat.judul} onClose={() => setGalat(null)}>{galat.teks}</MessageStrip>}
                {t?.berhenti && <MessageStrip tone="neg" title={`Proses ${jam(t.waktu)} berhenti.`}>{t.berhenti}</MessageStrip>}
                {t && t.galat.length > 0 && (
                    <MessageStrip tone="neg" title={`Proses ${jam(t.waktu)}: ${t.galat.length} gagal.`}>
                        <ul style={{ paddingLeft: "1rem", listStyle: "disc" }}>{t.galat.map((g) => <li key={g}>{g}</li>)}</ul>
                    </MessageStrip>
                )}
                {t && (t.ditolak > 0 || t.tidakPasti > 0) && (
                    <MessageStrip tone="warn" title={`${t.ditolak} faktur ditolak Accurate, ${t.tidakPasti} tidak pasti.`}>
                        Sebabnya ada di <Link href="/antrean-faktur">Antrean Faktur</Link>; robot tidak mengirim ulang yang ditolak atau tidak pasti.
                    </MessageStrip>
                )}
                {t && t.ditahan.length > 0 && (
                    <MessageStrip tone="warn" title={`${t.ditahan.length} invoice ditahan: tidak dikirim.`}>
                        <ul style={{ paddingLeft: "1rem", listStyle: "disc" }}>
                            {t.ditahan.map((x) => <li key={`${x.invoiceNo}-${x.reason}`}><span className="fi-mono">{x.invoiceNo} · {x.soNo || "-"}</span>: {x.reason}</li>)}
                        </ul>
                        Robot mencoba lagi di tiap proses; perbaiki sebabnya (misalnya perbarui Heinz.xlsx di bawah).
                    </MessageStrip>
                )}
                <KeyValues align="start" items={[
                    ["Akun Accurate robot", d?.akun ? `${d.akun.nama} · kirim otomatis ${d.akun.aktif ? "aktif" : "belum aktif"}` : "belum dihubungkan"],
                    ["Mapping", d?.peta ? `${angka(d.peta.barang)} barang · ${angka(d.peta.pelanggan)} pelanggan · ${angka(d.peta.sales)} sales (${d.peta.berkas}, ${jam(d.peta.diperbarui)})` : "belum dimuat"],
                    ["Proses terakhir", t ? `${jam(t.waktu)} · ${ringkas(t)}` : "belum pernah"],
                ]} />
                {bolehAntre && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                        {tombol("hubungkan", d?.akun ? "Ganti ke akun Accurate saya" : "Hubungkan akun Accurate saya", () => void aksi("hubungkan", { aksi: "hubungkan" }), !d?.akun)}
                        {d?.akun && (d.akun.aktif ? tombol("mati", "Hentikan kirim otomatis", () => void aksi("mati", { aksi: "otomatis", aktif: false }))
                            : tombol("aktif", "Aktifkan kirim otomatis", () => setDialog("aktif")))}
                        <Button variant="tertiary" busy={sibuk === "peta"} disabled={Boolean(sibuk)} disabledReason={sibuk ? "Robot sedang bekerja" : undefined}
                            onClick={() => pilihPeta.current?.click()}>
                            {d?.peta ? "Perbarui mapping (Heinz.xlsx)" : "Muat mapping (Heinz.xlsx)"}
                        </Button>
                        <input ref={pilihPeta} type="file" accept=".xlsx" hidden aria-label="Pilih Heinz.xlsx"
                            onChange={(e) => { peta(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                    </div>
                )}
                {bolehAntre && !d?.akun && (
                    <p className="fi-small fi-subtle">Masuk Accurate dulu di <Link href="/sesi-accurate">Sesi Accurate</Link> (database faktur), lalu tekan Hubungkan. Sesudah itu robot bekerja sendiri.</p>
                )}
                {t?.faktur && t.faktur.length > 0 && (
                    <ResponsiveTable<NonNullable<Putaran["faktur"]>[number]>
                        title={`Faktur proses ${jam(t.waktu)}`} count={t.faktur.length}
                        columns={[
                            { key: "invoice", header: "Invoice Dome", cell: (r) => <span className="fi-mono">{r.orderId.replace(/^HEINZ:/, "")}</span> },
                            { key: "status", header: "Status", cell: (r) => r.state },
                            { key: "nomor", header: "Faktur / sebab", cell: (r) => r.number || <span className="fi-small">{r.error}</span> },
                        ]}
                        rows={t.faktur} rowKey={(r) => r.orderId}
                        mobileItem={(r) => <ListItem doc={r.orderId.replace(/^HEINZ:/, "")} meta={r.number || r.error || r.state} />}
                        empty={{ title: "Tidak ada faktur dikirim" }}
                    />
                )}
                <ResponsiveTable<Putaran>
                    title="Riwayat robot faktur" count={d?.riwayat.length} status={data.status} error={data.error} onRetry={muatUlang}
                    columns={[
                        { key: "waktu", header: "Waktu", cell: (r) => <span className="fi-tnum">{jam(r.waktu)}</span> },
                        { key: "hasil", header: "Hasil", cell: ringkas },
                    ]}
                    rows={d?.riwayat ?? []} rowKey={(r) => r.waktu}
                    mobileItem={(r) => <ListItem doc={jam(r.waktu)} meta={ringkas(r)} />}
                    empty={{ title: "Robot faktur belum pernah berjalan", message: "Berjalan tiap 10 menit (07.00 sampai 21.00 WITA) sesudah akun Accurate dihubungkan." }}
                />
            </div>
            <ConfirmDialog open={dialog === "aktif"} onClose={() => setDialog(null)} tag="Accurate" title="Aktifkan kirim otomatis ke Accurate?" confirmLabel="Aktifkan" factsAlign="start"
                facts={[
                    ["Yang terjadi", "Robot menulis faktur Heinz ke Accurate sendiri tiap 10 menit, pukul 07.00 sampai 21.00 WITA"],
                    ["Akun Accurate", d?.akun?.nama ?? "-"],
                    ["Menghentikan", "Tekan Hentikan kirim otomatis. Faktur yang sudah masuk Accurate tetap ada"],
                ]}
                onConfirm={() => dariDialog("aktif", { aksi: "otomatis", aktif: true })} />
            <ConfirmDialog open={dialog === "uji"} onClose={() => setDialog(null)} tag="Accurate" title="Kirim 1 faktur ke Accurate sekarang?" confirmLabel="Kirim 1 faktur" factsAlign="start"
                facts={[
                    ["Yang terjadi", "Robot mengambil invoice baru dari Dome, lalu menulis 1 faktur Heinz ke Accurate"],
                    ["Fakturnya", "Faktur sungguhan. Bila salah, harus dibatalkan di Accurate"],
                    ["Akun Accurate", d?.akun?.nama ?? "-"],
                    ["Lama", "Bisa beberapa menit. Jangan tutup halaman"],
                ]}
                onConfirm={() => dariDialog("uji", { aksi: "jalankan", uji: true })} />
        </Section>
    );
}
