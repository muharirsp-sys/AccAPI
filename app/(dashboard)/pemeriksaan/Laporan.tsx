/*
 * Tujuan: Pemeriksaan, bagian Laporan (owner Q630, Q631, Q633): rancangan satu bulan untuk pemeriksa, laporan yang sudah disahkan untuk yang lain, dan cetaknya. Yang disahkan disimpan apa adanya dan tidak ikut berubah.
 * Caller: ./Pemeriksaan. Dependensi: GET /api/pemeriksaan?bagian=laporan, POST laporan, ./bersama. Main Functions: Laporan (default), Isi. Side Effects: HTTP, cetak.
 */
"use client";

import { useState } from "react";
import { DialogIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { BULAN, bulanGeser, masaAda, namaMasa } from "@/lib/buku/aturan";
import { STATUS_TEMUAN } from "@/lib/periksa/aturan";
import type { AngkaLaporan, IsiLaporan, Terbitan, isiLaporan } from "@/lib/periksa/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { tindak, usePeriksa, type Dasar, type Hak } from "./bersama";

type Jawab = Awaited<ReturnType<typeof isiLaporan>> & { hak: Hak; hariIni: string };
const ANGKA: readonly [Exclude<keyof AngkaLaporan, "dicatat" | "hari" | "hariTerbaca">, string, "uang" | "hari" | ""][] = [["transaksi", "Transaksi yang ikut diperiksa otomatis", ""], ["diputus", "Hasil pemeriksaan otomatis yang diputus", ""], ["diperiksa", "Sampel dan daftar yang diperiksa", ""], ["tidakSesuai", "Di antaranya tidak sesuai", ""], ["baru", "Temuan baru", ""], ["ditutup", "Temuan yang selesai", ""], ["terbuka", "Temuan yang masih berjalan", ""], ["lewat", "Lewat target", ""], ["berulang", "Masalah yang terulang", ""], ["tanpaPic", "Belum punya penanggung jawab", ""], ["hariTutup", "Rata-rata lama menyelesaikan", "hari"], ["kemungkinan", "Kemungkinan rugi yang masih berjalan", "uang"], ["terbukti", "Rugi yang terbukti, sejak awal", "uang"], ["kembali", "Yang sudah kembali, sejak awal", "uang"], ["ubahTutup", "Jurnal berubah sesudah bulannya ditutup", ""]];
const tulis = (v: number | null, jenis: "uang" | "hari" | "") => (v === null ? "-" : jenis === "uang" ? uang(v) : jenis === "hari" ? `${v.toLocaleString("id-ID", { maximumFractionDigits: 1 })} hari` : angka(v));
const sebagian = (l: AngkaLaporan) => l.transaksi !== null && l.hariTerbaca < l.hari;
export default function Laporan({ kabar, jaga }: Dasar) {
    const [di, setDi] = useState({ bulan: "", id: "" }), [sah, setSah] = useState(false), [catatan, setCatatan] = useState(""), [kirimId, setKirimId] = useState(() => crypto.randomUUID()), [load, ulang] = usePeriksa<Jawab>({ bagian: "laporan", ...(di.bulan ? { bulan: di.bulan } : {}), ...(di.id ? { id: di.id } : {}) }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Laporan" />;
    const terbitan = d.terbit.find((t) => t.id === di.id), akhir = d.bulan < d.hariIni.slice(0, 7), l = d.laporan;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Laporan" />
            <div className="flex flex-wrap items-end gap-3" data-tanpa-cetak>
                {d.hak.catat && <div style={{ flex: "1 1 160px", maxWidth: 240 }}><FormField label="Rancangan bulan">{(a) => <select {...a} className="fi-input" value={di.id ? "" : d.bulan} onChange={(e) => { if (e.target.value) setDi({ bulan: e.target.value, id: "" }); }}>{di.id && <option value="">Pilih bulan</option>}{masaAda(d.hariIni).filter((m) => BULAN.test(m)).map((m) => <option key={m} value={m}>{namaMasa(m)}</option>)}</select>}</FormField></div>}
                {d.terbit.length > 0 && <div style={{ flex: "1 1 220px", maxWidth: 360 }}><FormField label="Laporan yang sudah disahkan">{(a) => <select {...a} className="fi-input" value={di.id} onChange={(e) => { const t = d.terbit.find((x) => x.id === e.target.value); setDi(t ? { bulan: t.bulan, id: t.id } : { bulan: d.bulan, id: "" }); }}><option value="">Pilih laporan</option>{d.terbit.map((t) => <option key={t.id} value={t.id}>{namaMasa(t.bulan)}, {waktuWita(t.pada)}</option>)}</select>}</FormField></div>}
                {l && <Button onClick={() => window.print()}>Cetak</Button>}
                {l && !di.id && d.hak.catat && <Button variant="primary" disabled={!akhir} disabledReason={akhir ? undefined : "Disahkan sesudah bulannya berakhir"} onClick={() => setSah(true)}>Sahkan laporan</Button>}
            </div>
            {l ? <Isi l={l} terbitan={terbitan} /> : <Section title="Laporan"><EmptyState title={d.terbit.length ? "Pilih laporan yang mau dibaca" : "Belum ada laporan yang disahkan"} message={d.terbit.length ? undefined : "Laporan bisa dibaca di sini sesudah disahkan pemeriksa."} /></Section>}
            {sah && l && <DialogIsian jaga={jaga} terisi={Boolean(catatan)} open onClose={() => setSah(false)} title={`Sahkan laporan ${namaMasa(l.bulan)}?`} description="Angkanya disimpan seperti yang tampil sekarang dan bisa dibaca semua yang boleh membuka Pemeriksaan." confirmLabel="Sahkan laporan" confirmDisabled={catatan.trim() ? undefined : "Tulis kesimpulannya"} onConfirm={async () => { try { await tindak("laporan", { id: kirimId, bulan: l.bulan, catatan, sidik: d.sidik }); } catch (e) { ulang(); throw e; } setSah(false); setCatatan(""); setKirimId(crypto.randomUUID()); ulang(); kabar(`Laporan ${namaMasa(l.bulan)} disahkan.`); }}><IsianPanjang label="Kesimpulan pemeriksa" required baris={5} maks={2000} nilai={catatan} onUbah={setCatatan} /></DialogIsian>}
        </div>
    );
}
function Isi({ l, terbitan }: { l: IsiLaporan; terbitan?: Terbitan }) {
    const status = (t: IsiLaporan["temuan"][number]) => <StatusBadge tone={t.lewat ? "neg" : STATUS_TEMUAN[t.status].tone}>{t.lewat ? "Lewat target" : STATUS_TEMUAN[t.status].label}</StatusBadge>, lalu = namaMasa(bulanGeser(l.bulan, -1)), kurang = [l.kini, l.lalu].flatMap((x, i) => (sebagian(x) ? [`${i ? lalu : namaMasa(l.bulan)} ${angka(x.hariTerbaca)} dari ${angka(x.hari)} hari`] : [])), kosong = [l.kini, l.lalu].flatMap((x, i) => (x.dicatat ? [] : [i ? lalu : namaMasa(l.bulan)]));
    return (
        <>
            <Section title={`Laporan pemeriksaan ${namaMasa(l.bulan)}`} subtitle={terbitan ? `Disahkan ${terbitan.oleh}, ${waktuWita(terbitan.pada)}` : `Rancangan, dihitung ${waktuWita(l.dihitung)}`}>
                {terbitan ? <p className="fi-sect-in" style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{terbitan.catatan}</p> : <div className="fi-sect-in"><MessageStrip tone="info">Temuan rahasia tidak ikut di laporan.</MessageStrip></div>}
                <ResponsiveTable title="Ringkasan" rows={[...ANGKA]} rowKey={([k]) => k} empty={{ title: "Belum ada" }} columns={[{ key: "nama", header: "Yang dihitung", cell: ([, n]) => n }, { key: "kini", header: namaMasa(l.bulan), align: "end", cell: ([k, , j]) => <b>{tulis(l.kini[k], j)}</b> }, { key: "lalu", header: lalu, align: "end", cell: ([k, , j]) => tulis(l.lalu[k], j) }]} mobileItem={([k, n, j]) => <ListItem nama={n} amount={tulis(l.kini[k], j)} title={l.lalu[k] === null ? undefined : `${lalu} ${tulis(l.lalu[k], j)}`} />} />
                {(kurang.length > 0 || kosong.length > 0) && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>{[kosong.length && `Pemeriksaan belum dipakai pada ${kosong.join(" dan ")}, jadi angkanya tidak ada.`, kurang.length && `Jurnal yang sudah terbaca: ${kurang.join("; ")}.`].filter(Boolean).join(" ")}</p>}
            </Section>
            <Section title="Temuan" subtitle={l.temuan.length ? `${angka(l.temuan.length)} temuan${l.bagian.length ? `. Yang masih berjalan: ${l.bagian.map((b) => `${b.bagian} ${angka(b.terbuka)}`).join(", ")}` : ""}` : undefined}>
                {!l.temuan.length ? <EmptyState title="Tidak ada temuan bulan ini" /> : <ResponsiveTable title="Temuan" rows={l.temuan} rowKey={(t) => t.nomor} empty={{ title: "Belum ada" }}
                    columns={[{ key: "judul", header: "Temuan", cell: (t) => <>{t.judul} <span className="fi-kode">{t.nomor}</span>{t.penjelasan && <><br /><span className="fi-small fi-muted">Penjelasan bagian: {t.penjelasan}</span></>}</> }, { key: "pic", header: "Penanggung jawab", cell: (t) => <>{t.pic || "Belum ada"}<br /><span className="fi-small fi-muted">{t.bagian}</span></> }, { key: "terbukti", header: "Rugi terbukti", align: "end", cell: (t) => uang(t.terbukti) }, { key: "kembali", header: "Sudah kembali", align: "end", cell: (t) => uang(t.kembali) }, { key: "target", header: "Target", cell: (t) => (t.target ? tanggalWita(t.target) : "-") }, { key: "status", header: "Status", cell: status }]}
                    mobileItem={(t) => <ListItem doc={t.nomor} amount={t.terbukti === null ? undefined : uang(t.terbukti)} title={t.judul} meta={[t.pic || t.bagian, t.penjelasan].filter(Boolean).join(". ")} badge={status(t)} />} />}
            </Section>
            {l.periksa.length > 0 && <Section title="Sampel dan pemeriksaan yang selesai"><ResponsiveTable title="Pemeriksaan" rows={l.periksa} rowKey={(p) => `${p.judul}|${p.lingkup}|${p.ringkasan}`} empty={{ title: "Belum ada" }} columns={[{ key: "judul", header: "Pemeriksaan", cell: (p) => <>{p.judul}<br /><span className="fi-small fi-muted">{p.lingkup}</span></> }, { key: "jumlah", header: "Diperiksa", align: "end", cell: (p) => angka(p.jumlah) }, { key: "tidak", header: "Tidak sesuai", align: "end", cell: (p) => angka(p.tidak) }, { key: "ringkasan", header: "Ringkasan", cell: (p) => p.ringkasan }]} mobileItem={(p) => <ListItem nama={p.judul} amount={`${angka(p.tidak)} dari ${angka(p.jumlah)}`} title={p.ringkasan} meta="Tidak sesuai dari yang diperiksa" />} /></Section>}
            {l.uji.length > 0 && <Section title="Pemeriksaan otomatis yang belum tuntas" subtitle="Keadaan saat laporan dihitung"><ResponsiveTable title="Pemeriksaan otomatis" rows={l.uji} rowKey={(u) => u.nama} empty={{ title: "Belum ada" }} columns={[{ key: "nama", header: "Pemeriksaan", cell: (u) => <>{u.nama}<br /><span className="fi-small fi-muted">{u.bagian}</span></> }, { key: "belum", header: "Belum diputus", align: "end", cell: (u) => (u.mati ? "Dimatikan" : !u.dibaca ? "Belum berjalan" : angka(u.belum)) }, { key: "nilai", header: "Nilai transaksi", align: "end", cell: (u) => (u.nilai ? uang(u.nilai) : "-") }]} mobileItem={(u) => <ListItem nama={u.nama} amount={u.mati ? "Dimatikan" : !u.dibaca ? "Belum berjalan" : angka(u.belum)} title={`${u.bagian}${u.nilai ? `, ${uang(u.nilai)}` : ""}`} />} /></Section>}
        </>
    );
}
