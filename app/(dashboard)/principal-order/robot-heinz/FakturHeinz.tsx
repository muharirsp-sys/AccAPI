"use client";
/*
 * Tujuan: Bagian "Faktur ke Accurate" di layar Robot Heinz: pemetaan dari Heinz.xlsx admin, lalu zip Ekspor invoice Dome ->
 *   pratinjau faktur -> Antrekan. Kirim ke Accurate tetap dari Antrean Faktur (sesi Accurate penekan), bukan dari sini.
 * Caller: RobotHeinz.tsx. Dependensi: /api/principal-order/heinz, components/fiori.
 * Main Functions: FakturHeinz. Side Effects: POST pemetaan (menyimpan data/heinz/peta.json), POST pratinjau, POST antrekan.
 */
import { useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import { useLoad, type Load } from "@/components/fiori/interactive";

type Peta = { barang: number; pelanggan: number; sales: number; diperbarui: string; oleh: string; berkas: string } | null;
type Siap = { key: string; soNo: string; invoiceNo: string; customerNo: string; outlet: string; branch: string; salesman: string;
    salesmanId: number; lineCount: number; netDome: number; total: number };
type Tahan = { soNo: string; invoiceNo: string; reason: string };
type Pratinjau = { berkas: string; ready: Siap[]; skipped: Tahan[] };

const API = "/api/principal-order/heinz";
const rp = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";

async function muatPeta(): Promise<Load<Peta>> {
    try {
        const r = await fetch(API, { cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? { status: "siap", data: j.peta as Peta } : { status: "galat", error: j.error || `HTTP ${r.status}` };
    } catch {
        return { status: "galat", error: "Server tidak dapat dihubungi" };
    }
}

async function unggah(isian: Record<string, string | File>) {
    const form = new FormData();
    for (const [k, v] of Object.entries(isian)) form.append(k, v);
    try {
        const r = await fetch(API, { method: "POST", body: form });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? { data: j } : { error: String(j.error || `HTTP ${r.status}`), skipped: (j.skipped ?? []) as Tahan[] };
    } catch {
        return { error: "Server tidak dapat dihubungi", skipped: [] as Tahan[] };
    }
}

export default function FakturHeinz({ bolehAntre }: { bolehAntre: boolean }) {
    const [peta, muatUlangPeta] = useLoad(muatPeta);
    const [zip, setZip] = useState<File | null>(null);
    const [pratinjau, setPratinjau] = useState<Pratinjau | null>(null);
    const [sibuk, setSibuk] = useState<"peta" | "pratinjau" | "antre" | null>(null);
    const [pesan, setPesan] = useState<{ tone: "pos" | "neg"; title: string; body?: string; antre?: boolean } | null>(null);

    const simpanPeta = async (file: File | null) => {
        if (!file) return;
        setSibuk("peta"); setPesan(null);
        const hasil = await unggah({ jenis: "peta", file });
        setSibuk(null);
        if (hasil.error) setPesan({ tone: "neg", title: "Pemetaan tidak tersimpan.", body: hasil.error });
        else { setPesan({ tone: "pos", title: `Pemetaan dari ${file.name} tersimpan.` }); setPratinjau(null); }
        muatUlangPeta();
    };
    const lihat = async (file: File | null) => {
        setZip(file); setPratinjau(null); setPesan(null);
        if (!file) return;
        setSibuk("pratinjau");
        const hasil = await unggah({ jenis: "ekspor", file });
        setSibuk(null);
        if (hasil.error) setPesan({ tone: "neg", title: "Ekspor belum bisa dibaca.", body: hasil.error });
        else setPratinjau(hasil.data as Pratinjau);
    };
    const antrekan = async () => {
        if (!zip) return;
        setSibuk("antre"); setPesan(null);
        const hasil = await unggah({ jenis: "ekspor", file: zip, antrekan: "true" });
        setSibuk(null);
        if (hasil.error) { setPesan({ tone: "neg", title: "Tidak ada yang diantrekan.", body: hasil.error }); return; }
        const d = hasil.data as { queued: number; alreadyPosted: string[]; skipped: Tahan[] };
        setPratinjau(null); setZip(null);
        setPesan({ tone: "pos", antre: true, title: `${d.queued} faktur masuk Antrean Faktur.`,
            body: [d.alreadyPosted.length ? `${d.alreadyPosted.length} ternyata sudah ada di Accurate (ditandai terposting, tidak dikirim).` : "",
                d.skipped.length ? `${d.skipped.length} tidak ikut: ${d.skipped.map((s) => `${s.invoiceNo || s.soNo} (${s.reason})`).join("; ")}.` : ""].filter(Boolean).join(" ") });
    };

    const p = peta.data;
    const siap = pratinjau?.ready ?? [];
    const tahan = pratinjau?.skipped ?? [];
    return (
        <Section title="Faktur ke Accurate" subtitle="ekspor invoice Dome jadi Antrean Faktur; kirimnya tetap dari Antrean Faktur">
            <div className="fi-sect-in" style={{ display: "grid", gap: "var(--stack)" }}>
                {pesan && (
                    <MessageStrip tone={pesan.tone} title={pesan.title} onClose={() => setPesan(null)}>
                        {pesan.body}{pesan.antre && <> <Link href="/antrean-faktur">Buka Antrean Faktur</Link> lalu tekan Kirim dengan sesi Accurate Anda.</>}
                    </MessageStrip>
                )}
                <KeyValues align="start" items={[
                    ["Pemetaan", p ? `${rp(p.barang)} barang · ${rp(p.pelanggan)} pelanggan · ${rp(p.sales)} sales` : peta.status === "galat" ? peta.error ?? "tidak terbaca" : "belum dimuat"],
                    ["Sumber", p ? `${p.berkas}, ${jam(p.diperbarui)}${p.oleh ? `, oleh ${p.oleh}` : ""}` : "Heinz.xlsx admin (sheet Mapping Satuan, Mapping Kode Cust, Mapping Sales)"],
                ]} />
                {bolehAntre ? (
                    <div className="fi-formgrid">
                        <div className="fi-dropzone">
                            <label className="fi-label" htmlFor="heinz-peta">{p ? "Perbarui pemetaan" : "Muat pemetaan"}</label>
                            <span>Heinz.xlsx admin · dipakai sampai diganti</span>
                            <input id="heinz-peta" className="fi-input" type="file" accept=".xlsx" disabled={Boolean(sibuk)}
                                onChange={(e) => { void simpanPeta(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                        </div>
                        <div className="fi-dropzone" data-ok={zip ? "true" : undefined}>
                            <label className="fi-label" htmlFor="heinz-ekspor">Zip Ekspor invoice</label>
                            <span>{zip ? <b>{zip.name}</b> : "Dome › Ekspor invoice · DDIF_HH_CSV · Tagihan"}</span>
                            <input id="heinz-ekspor" className="fi-input" type="file" accept=".zip" disabled={Boolean(sibuk) || !p}
                                title={!p ? "Muat pemetaan Heinz.xlsx dulu" : undefined} onChange={(e) => void lihat(e.target.files?.[0] ?? null)} />
                        </div>
                    </div>
                ) : <p className="fi-small fi-why">Menyiapkan faktur butuh izin ubah order.</p>}

                {tahan.length > 0 && (
                    <MessageStrip tone="warn" title={`${tahan.length} invoice ditahan: tidak diantrekan.`}>
                        <ul style={{ paddingLeft: "1rem", listStyle: "disc" }}>
                            {tahan.map((t) => <li key={`${t.invoiceNo}-${t.soNo}`}><span className="fi-mono">{t.invoiceNo || "-"} · {t.soNo || "-"}</span>: {t.reason}</li>)}
                        </ul>
                    </MessageStrip>
                )}
                {pratinjau && (
                    <ResponsiveTable<Siap>
                        title={`Siap diantrekan · ${pratinjau.berkas}`} count={siap.length}
                        actions={bolehAntre && siap.length > 0 ? (
                            <Button variant="primary" icon={<Send className="fi-icon" aria-hidden />} busy={sibuk === "antre"}
                                disabledReason={sibuk ? "Sedang memproses" : undefined} onClick={() => void antrekan()}>
                                Antrekan {siap.length} faktur
                            </Button>
                        ) : undefined}
                        columns={[
                            { key: "invoice", header: "Invoice Dome", cell: (r) => <span className="fi-mono">{r.invoiceNo}</span> },
                            { key: "so", header: "SO", secondary: true, cell: (r) => <span className="fi-mono">{r.soNo}</span> },
                            { key: "pelanggan", header: "Pelanggan", cell: (r) => <><span className="fi-mono">{r.customerNo}</span> <span className="fi-small fi-subtle">{r.outlet}</span></> },
                            { key: "sales", header: "Sales", secondary: true, cell: (r) => r.salesmanId ? r.salesman : <span title="Pegawai tidak aktif atau tidak ada di master Accurate">{r.salesman} (tanpa sales)</span> },
                            { key: "baris", header: "Baris", align: "end", cell: (r) => <span className="fi-tnum">{r.lineCount}</span> },
                            { key: "total", header: "Total faktur", align: "end", cell: (r) => <span className="fi-tnum">{rp(r.total)}</span> },
                            { key: "dome", header: "Net Dome", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{rp(r.netDome)}</span> },
                        ]}
                        rows={siap} rowKey={(r) => r.key}
                        mobileItem={(r) => <ListItem doc={r.invoiceNo} title={`${r.customerNo} ${r.outlet}`} meta={`${r.soNo} · ${r.lineCount} baris · ${r.salesman}`} amount={rp(r.total)} />}
                        empty={{ title: "Tidak ada faktur yang siap", message: "Semua invoice di zip ini ditahan atau sudah pernah diantrekan; lihat alasannya di atas." }}
                    />
                )}
            </div>
        </Section>
    );
}
