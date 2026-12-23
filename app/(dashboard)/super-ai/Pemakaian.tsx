/*
 * Tujuan: Pusat pengelolaan SuPer AI (owner Q697, Q702, Q874, Q909, Q911, Q950): sisa token, sakelar tiap fitur, batas per akun, dan hasil yang didapat. Tanpa isi percakapan siapa pun.
 * Caller: ./SuperAi.tsx (pemegang super_ai.kelola). Dependensi: /api/super-ai/kelola, lib/super-ai/aturan. Main Functions: Pemakaian (default), FormulirKuota. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirimAi } from "@/components/super-ai/kirim";
import { FITUR, NILAI, type Fitur, type Nilai } from "@/lib/super-ai/aturan";
import type { ringkasPemakaian } from "@/lib/super-ai/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";

const URL_KELOLA = "/api/super-ai/kelola";
type Data = Awaited<ReturnType<typeof ringkasPemakaian>>;
const angka = (n: number) => Math.round(n).toLocaleString("id-ID"), tgl = (t: string | null) => (t && /^\d{4}-/.test(t) ? tanggalWita(t) : t);
const SEBAB: Record<string, string> = { ai: "Penjelasan jadi", ditolak: "Jawaban AI ditolak pemeriksa angka", gagal: "Layanan AI tidak menjawab", ditahan: "Tidak dikirim karena memuat data yang harus disamarkan", sibuk: "Terlalu banyak permintaan bersamaan", mati: "Fitur dimatikan", kuota: "Ditahan karena kuota menipis", batas_akun: "Batas harian akun tercapai" };

export default function Pemakaian() {
    const [load, ulang] = useLoad(useCallback(() => baca(URL_KELOLA, (j) => j as unknown as Data, "Pemakaian gagal dimuat."), []));
    const [ubah, setUbah] = useState<Fitur | null>(null), [kuota, setKuota] = useState(false), [kabar, setKabar] = useState(""), d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="Pemakaian belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat pemakaian" />;
    const s = d.setelan, selesai = (t: string) => { setKabar(t); ulang(); }, per = (f: string) => d.fitur.find((x) => x.fitur === f);
    const perHasil = (x: { jadi: number; token: number }) => (x.jadi ? `${angka(x.token / x.jadi)} token` : "Belum ada");
    return (
        <div className="grid gap-3">
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {!d.kunciTerisi && <MessageStrip tone="warn" title="Kunci layanan AI belum terpasang di server.">Semua penjelasan memakai aturan AccAPI sampai kuncinya diisi.</MessageStrip>}
            {d.tanda && <MessageStrip tone={d.tanda >= 95 ? "neg" : "warn"} title={`Token terpakai ${d.persen.toLocaleString("id-ID")}%.`}>{d.tanda >= 95 ? "Hanya penjelasan saran order Sales yang masih memakai AI." : d.tanda >= 85 ? "Penjelasan pencapaian untuk SPV sudah memakai aturan, tanpa AI." : "Pada 85% fitur yang bisa ditunda mulai berhenti memakai AI."}</MessageStrip>}
            <Section id="kuota" title="Kuota token" subtitle={s.saldo ? `Sisa dicocokkan ${waktuWita(s.saldo.pada)}` : "Sisa belum pernah dicocokkan dengan panel penyedia"} actions={<Button onClick={() => setKuota(true)}>Ubah kuota…</Button>}><div className="fi-sect-in grid gap-2">
                <KeyValues align="start" items={[["Sisa", `${angka(d.sisa)} dari ${angka(s.total)} token`], ["Terpakai", `${d.persen.toLocaleString("id-ID")}%`], ["Rata-rata per hari", `${angka(d.rataHarian)} token`], ["Perkiraan habis", tgl(d.habis) ?? "Belum bisa dihitung"], ["Paket berakhir", tgl(d.akhirPaket) ?? "Tanggal mulai belum diisi"], ["Batas per akun", `${angka(s.batasAkun)} permintaan AI sehari`]]} />
                <p className="fi-small fi-muted">Pembuatan Summary Promo memakai paket yang sama tetapi tidak tercatat di sini. Cocokkan sisanya dengan panel penyedia, misalnya sebulan sekali.</p>
            </div></Section>
            <Section id="fitur" title="Fitur yang memakai AI" subtitle="Bila dimatikan, layarnya tetap jalan dengan penjelasan dari aturan">
                <ResponsiveTable<Fitur> title="Fitur yang memakai AI" rows={Object.keys(FITUR) as Fitur[]} rowKey={(f) => f} empty={{ title: "Tidak ada fitur" }}
                    columns={[{ key: "nama", header: "Fitur", cell: (f) => FITUR[f].nama }, { key: "jadi", header: "Jadi bulan ini", align: "end", cell: (f) => angka(per(f)?.jadi ?? 0) }, { key: "token", header: "Per hasil", align: "end", secondary: true, cell: (f) => perHasil(per(f) ?? { jadi: 0, token: 0 }) },
                        { key: "status", header: "Status", cell: (f) => <StatusBadge tone={s.fitur[f] ? "pos" : "neu"}>{s.fitur[f] ? "Menyala" : "Mati"}</StatusBadge> },
                        { key: "aksi", header: "Tindakan", cell: (f) => <Button aria-label={`${s.fitur[f] ? "Matikan" : "Nyalakan"} ${FITUR[f].nama}`} onClick={() => setUbah(f)}>{s.fitur[f] ? "Matikan…" : "Nyalakan…"}</Button> }]}
                    mobileItem={(f) => <div><ListItem doc={FITUR[f].nama} title="" meta={`${angka(per(f)?.jadi ?? 0)} jadi bulan ini`} badge={<StatusBadge tone={s.fitur[f] ? "pos" : "neu"}>{s.fitur[f] ? "Menyala" : "Mati"}</StatusBadge>} /><span className="fi-btnrow px-3"><Button aria-label={`${s.fitur[f] ? "Matikan" : "Nyalakan"} ${FITUR[f].nama}`} onClick={() => setUbah(f)}>{s.fitur[f] ? "Matikan…" : "Nyalakan…"}</Button></span></div>} />
            </Section>
            <Section id="hasil" title="Hasil bulan ini" subtitle={`${angka(d.sebab.reduce((n, x) => n + x.n, 0))} permintaan`}><div className="fi-sect-in grid gap-3">
                {d.sebab.length === 0 ? <p className="fi-small fi-muted">Belum ada permintaan ke AI bulan ini.</p> : <KeyValues items={[...d.sebab].sort((a, z) => z.n - a.n).map((x) => [SEBAB[x.hasil] ?? x.hasil, angka(x.n)])} />}
                {d.umpan.length > 0 && <><b>Penilaian pemakai</b><KeyValues items={d.umpan.map((x) => [NILAI[x.nilai as Nilai].label, angka(x.n)])} /></>}
            </div></Section>
            {d.peran.length > 0 && <Section id="peran" title="Menurut peran bulan ini">
                <ResponsiveTable<Data["peran"][number]> title="Menurut peran" rows={d.peran} rowKey={(p) => p.peran} empty={{ title: "Belum ada pemakaian" }} columns={[{ key: "peran", header: "Peran", cell: (p) => p.peran }, { key: "jadi", header: "Penjelasan jadi", align: "end", cell: (p) => angka(p.jadi) }, { key: "token", header: "Token", align: "end", cell: (p) => angka(p.token) }]}
                    mobileItem={(p) => <ListItem doc={p.peran} title="" meta={`${angka(p.jadi)} penjelasan`} amount={`${angka(p.token)} token`} />} />
            </Section>}
            {ubah && <ConfirmDialog open onClose={() => setUbah(null)} title={`${s.fitur[ubah] ? "Matikan" : "Nyalakan"} ${FITUR[ubah].nama.toLowerCase()}?`} factsAlign="start" confirmLabel={s.fitur[ubah] ? "Matikan" : "Nyalakan"}
                facts={s.fitur[ubah] ? [["Akibat", "Layarnya tetap jalan. Penjelasannya memakai aturan AccAPI, tanpa AI"]] : [["Yang dikirim", "Angka dan pertanyaan yang sudah disamarkan. Nama orang, toko, kontak, dan nomor dokumen diganti kode"], ["Akibat", "Memakai kuota token perusahaan"]]}
                onConfirm={async () => { const aktif = !s.fitur[ubah]; await kirimAi(URL_KELOLA, { fitur: ubah, aktif }); setUbah(null); selesai(`${FITUR[ubah].nama}: ${aktif ? "dinyalakan" : "dimatikan"}.`); }} />}
            {kuota && <FormulirKuota d={d} onTutup={() => setKuota(false)} onSelesai={(t) => { setKuota(false); selesai(t); }} />}
        </div>
    );
}

function FormulirKuota({ d, onTutup, onSelesai }: { d: Data; onTutup: () => void; onSelesai: (t: string) => void }) {
    const s = d.setelan, [f, setF] = useState({ total: String(s.total), hari: String(s.hari), mulai: s.mulai ?? "", batasAkun: String(s.batasAkun), saldo: "" });
    const isi = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value })), n = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/[.\s]/g, "")));
    const angkaInput = (k: keyof typeof f, label: string, help?: string, wajib = true) => <FormField label={label} required={wajib} help={help}>{(a) => <input {...a} className="fi-input" inputMode="numeric" value={f[k]} onChange={isi(k)} />}</FormField>;
    return <ConfirmDialog open onClose={onTutup} title="Ubah kuota" confirmLabel="Simpan" facts={[]}
        onConfirm={async () => { await kirimAi(URL_KELOLA, { total: n(f.total), hari: n(f.hari), mulai: f.mulai || null, batasAkun: n(f.batasAkun), ...(f.saldo.trim() ? { saldo: n(f.saldo) } : {}) }); onSelesai("Kuota tersimpan."); }}>
        <div className="grid gap-3">
            {angkaInput("saldo", "Sisa token di panel penyedia sekarang", "Kosongkan bila tidak sedang mencocokkan.", false)}
            {angkaInput("total", "Isi paket (token)")}
            {angkaInput("hari", "Masa paket (hari)")}
            <FormField label="Paket mulai">{(a) => <input {...a} type="date" className="fi-input" value={f.mulai} onChange={isi("mulai")} />}</FormField>
            {angkaInput("batasAkun", "Batas permintaan AI per akun sehari", "0 berarti tidak ada permintaan AI sama sekali.")}
        </div>
    </ConfirmDialog>;
}
