/*
 * Tujuan: Panel "Ringkasan WA 16.30" di tab Hierarki (owner 12 Des 2026): status server WA (nomor bot), pemetaan SPV/SM -> grup WhatsApp tim,
 *   pratinjau pesan, Kirim sekarang, hasil kiriman terakhir. Pengiriman otomatis Senin–Sabtu 16.30 WITA berjalan di server.
 * Caller: tabs/TabHierarki.tsx.
 * Dependensi: ../shared (ambilFk, tulisFk, useIzinFk), components/fiori/{core,interactive}.
 * Main Functions: RingkasanWa (default).
 * Side Effects: GET/PUT/POST /api/form-kontrol/ringkasan-wa (POST kirim = pesan WhatsApp sungguhan ke grup).
 */
"use client";

import { useCallback, useState } from "react";
import { Eye, RefreshCw, Save, Send } from "lucide-react";
import { Button, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, useLoad, type Load } from "@/components/fiori/interactive";
import { tanggalWita } from "@/lib/tampil";
import { ambilFk, tulisFk, useIzinFk } from "../shared";

type Grup = { id: string; nama: string };
type Penerima = { kunci: string; jenis: "SPV" | "SM"; nama: string };
type Hasil = { tanggal: string; pada: string; pemicu: string; terkirim: string[]; gagal: { kunci: string; pesan: string }[]; lewati: string[] };
type Data = { siap: boolean; status: string; galat: string | null; grupWa: Grup[]; penerima: Penerima[]; grup: Record<string, { chatId: string; nama: string }>; hasil: Hasil | null };

const KET_STATUS: Record<string, string> = {
    "BELUM DIPASANG": "Server WA belum dipasang (untuk IT: WA_URL kosong). Ringkasan tidak dikirim.",
    "TIDAK TERJANGKAU": "Server WA tidak menjawab. Ringkasan tidak terkirim sampai server WA hidup lagi.",
    SCAN_QR_CODE: "Nomor bot belum terhubung: pindai kode QR di dasbor server WA dengan WhatsApp nomor bot.",
    STARTING: "Server WA sedang menyala; muat ulang sebentar lagi.",
    FAILED: "Sesi WA gagal; mulai ulang sesi di dasbor server WA.",
    STOPPED: "Sesi WA berhenti; mulai sesi di dasbor server WA.",
};
/** Status server WA -> label lencana; nilai mentahnya tetap dipakai kode. */
const LABEL_STATUS: Record<string, string> = {
    "BELUM DIPASANG": "Belum dipasang", "TIDAK TERJANGKAU": "Tidak menjawab", SCAN_QR_CODE: "Perlu pindai QR", STARTING: "Sedang menyala",
    FAILED: "Gagal", STOPPED: "Berhenti", WORKING: "Tersambung", "TIDAK DIKENAL": "Belum diketahui",
};
/** Jawaban GET apa pun bentuknya (server lama / galat proxy) tidak boleh merusak tab Hierarki: bagian yang tidak dikenal = kosong. */
function bacaData(j: Record<string, unknown>): Data {
    const h = j.hasil as Hasil | null;
    return { siap: j.siap === true, status: typeof j.status === "string" ? j.status : "TIDAK DIKENAL", galat: typeof j.galat === "string" ? j.galat : null,
        grupWa: Array.isArray(j.grupWa) ? (j.grupWa as Grup[]) : [], penerima: Array.isArray(j.penerima) ? (j.penerima as Penerima[]) : [],
        grup: j.grup && typeof j.grup === "object" && !Array.isArray(j.grup) ? (j.grup as Data["grup"]) : {},
        hasil: h && Array.isArray(h.terkirim) && Array.isArray(h.gagal) && Array.isArray(h.lewati) ? h : null };
}
const jam = (iso: string) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" });

export default function RingkasanWa() {
    const izin = useIzinFk("manage");
    const [load, muatUlang] = useLoad(useCallback((): Promise<Load<Data>> => ambilFk("/api/form-kontrol/ringkasan-wa", bacaData,
        "Setelan Ringkasan WA belum berhasil dimuat."), []));
    const [draf, setDraf] = useState<Record<string, string> | null>(null);
    const [pesan, setPesan] = useState<{ kunci: string; teks: string | null }[] | null>(null);
    const [kirim, setKirim] = useState(false);
    const [info, setInfo] = useState<{ tone: "pos" | "neg"; teks: string } | null>(null);
    const [sibuk, setSibuk] = useState("");

    // Saat memuat ulang data lama tetap tampil (useLoad); tanpa data sama sekali = galat atau kerangka.
    const d = load.data;
    if (!d) return <Section title="Ringkasan WA 16.30"><div className="fi-sect-in">{load.status === "galat" ? <MessageStrip tone="neg" title={load.error ?? "Setelan Ringkasan WA belum berhasil dimuat."} /> : <Skeleton rows={3} />}</div></Section>;
    const pilihan = draf ?? Object.fromEntries(Object.entries(d.grup).map(([k, v]) => [k, v.chatId]));
    const berubah = draf !== null && d.penerima.some((p) => (draf[p.kunci] ?? "") !== (d.grup[p.kunci]?.chatId ?? ""));
    const namaGrup = (id: string) => d.grupWa.find((g) => g.id === id)?.nama ?? Object.values(d.grup).find((g) => g.chatId === id)?.nama ?? id;
    const siapKirim = d.status === "WORKING";
    const nTerpeta = d.penerima.filter((p) => pilihan[p.kunci]).length;
    const alasanKirim = izin ?? (!siapKirim ? "Server WA belum siap." : nTerpeta === 0 ? "Belum ada grup yang dipilih." : berubah ? "Simpan pilihan grup dulu." : undefined);

    const jalan = async (nama: string, f: () => Promise<void>) => {
        setSibuk(nama); setInfo(null);
        try { await f(); } catch (e) { setInfo({ tone: "neg", teks: e instanceof Error ? e.message : String(e) }); } finally { setSibuk(""); }
    };
    const simpan = () => jalan("simpan", async () => {
        const grup = Object.fromEntries(d.penerima.map((p) => [p.kunci, pilihan[p.kunci] ? { chatId: pilihan[p.kunci], nama: namaGrup(pilihan[p.kunci]) } : null]));
        await tulisFk("/api/form-kontrol/ringkasan-wa", { method: "PUT", body: { grup }, gagal: "Pilihan grup belum tersimpan." });
        setDraf(null); setInfo({ tone: "pos", teks: "Pilihan grup tersimpan." }); muatUlang();
    });
    const pratinjau = (hanya?: string[]) => jalan("pratinjau", async () => {
        const r = await fetch("/api/form-kontrol/ringkasan-wa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aksi: "pratinjau", hanya }) });
        const j = await r.json().catch(() => null) as { pesan?: { kunci: string; teks: string | null }[]; error?: string } | null;
        if (!r.ok || !j?.pesan) throw new Error(j?.error ?? "Pratinjau belum berhasil dimuat.");
        setPesan(j.pesan);
    });

    return (
        <Section title="Ringkasan WA 16.30" subtitle="Senin–Sabtu pukul 16.30 WITA ke grup WhatsApp tiap SPV dan SM"
            actions={<>
                <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
                <Button icon={<Eye className="fi-icon" aria-hidden />} busy={sibuk === "pratinjau"} onClick={() => pratinjau()}>Pratinjau hari ini</Button>
                <Button icon={<Send className="fi-icon" aria-hidden />} disabled={Boolean(alasanKirim)} disabledReason={alasanKirim}
                    onClick={() => setKirim(true)}>Kirim sekarang</Button>
            </>}>
            <div className="fi-sect-in">
            <p className="fi-small">Nomor bot: <StatusBadge tone={siapKirim ? "pos" : "neg"}>{LABEL_STATUS[d.status] ?? d.status}</StatusBadge>{" "}
                {!siapKirim && (KET_STATUS[d.status] ?? d.galat ?? "")}</p>
            <p className="fi-small fi-muted">Masukkan nomor bot ke grup WhatsApp tim, lalu pilih grupnya. Grup SPV menerima rincian per salesman, grup SM satu baris per SPV.</p>
            {info && <MessageStrip tone={info.tone} title={info.teks} onClose={() => setInfo(null)} />}
            <div className="overflow-x-auto"><table className="fi-table">
                <thead><tr><th scope="col">Penerima</th><th scope="col">Grup WhatsApp</th><th scope="col"><span className="sr-only">Aksi</span></th></tr></thead>
                <tbody>
                    {d.penerima.map((p) => {
                        const v = pilihan[p.kunci] ?? "";
                        return (
                            <tr key={p.kunci}>
                                <th scope="row">{p.jenis} {p.nama}</th>
                                <td>
                                    <select className="fi-input" aria-label={`Grup WhatsApp ${p.jenis} ${p.nama}`} value={v} disabled={Boolean(izin)}
                                        onChange={(e) => setDraf({ ...pilihan, [p.kunci]: e.target.value })}>
                                        <option value="">Tidak dikirimi</option>
                                        {v && !d.grupWa.some((g) => g.id === v) && <option value={v}>{namaGrup(v)} (tidak terbaca dari server WA)</option>}
                                        {d.grupWa.map((g) => <option key={g.id} value={g.id}>{g.nama}</option>)}
                                    </select>
                                </td>
                                <td><Button variant="tertiary" onClick={() => pratinjau([p.kunci])}>Pratinjau</Button></td>
                            </tr>
                        );
                    })}
                </tbody>
            </table></div>
            {berubah && <Button variant="primary" className="justify-self-start" icon={<Save className="fi-icon" aria-hidden />} busy={sibuk === "simpan"} disabled={Boolean(izin)} disabledReason={izin} onClick={simpan}>Simpan pilihan grup</Button>}
            {d.hasil && <p className="fi-small">Terakhir ({d.hasil.pemicu}, {jam(d.hasil.pada)}, ringkasan {tanggalWita(d.hasil.tanggal)}): terkirim {d.hasil.terkirim.length}
                {d.hasil.lewati.length > 0 && `, tanpa salesman ${d.hasil.lewati.length}`}{d.hasil.gagal.length > 0 && `, gagal ${d.hasil.gagal.length}: ${d.hasil.gagal.map((g) => `${g.kunci} (${g.pesan})`).join("; ")}`}</p>}
            {pesan && (
                <div className="grid gap-3">
                    <Button className="justify-self-start" onClick={() => setPesan(null)}>Tutup pratinjau</Button>
                    {pesan.map((m) => (
                        <figure key={m.kunci}>
                            <figcaption className="fi-small"><strong>{m.kunci.replace(":", " ")}</strong>{pilihan[m.kunci] ? ` → ${namaGrup(pilihan[m.kunci])}` : " (tidak dikirimi)"}</figcaption>
                            <pre className="fi-small" style={{ whiteSpace: "pre-wrap" }}>{m.teks ?? "Tidak ada salesman berjadwal hari ini, jadi tidak dikirim."}</pre>
                        </figure>
                    ))}
                </div>
            )}
            </div>
            <ConfirmDialog open={kirim} onClose={() => setKirim(false)} title="Kirim ringkasan hari ini sekarang?"
                description="Pesan WhatsApp langsung dikirim ke grup yang dipilih. Kiriman otomatis 16.30 tetap berjalan, jadi grup bisa menerima dua kali."
                facts={[["Grup terpilih", String(nTerpeta)], ["Server WA", LABEL_STATUS[d.status] ?? d.status]]} confirmLabel="Kirim sekarang" confirmDisabled={izin}
                onConfirm={async () => {
                    const r = await fetch("/api/form-kontrol/ringkasan-wa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aksi: "kirim" }) });
                    const j = await r.json().catch(() => null) as (Hasil & { error?: string }) | null;
                    if (!r.ok || !j) throw new Error(j?.error ?? "Ringkasan belum terkirim.");
                    setKirim(false);
                    setInfo({ tone: j.gagal.length ? "neg" : "pos", teks: `Terkirim ${j.terkirim.length} grup${j.gagal.length ? `, gagal ${j.gagal.length}` : ""}.` });
                    muatUlang();
                }} />
        </Section>
    );
}
