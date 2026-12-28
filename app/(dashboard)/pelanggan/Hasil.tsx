/*
 * Tujuan: Hasil peluang jual untuk BD (P1.6, owner Q1161-Q1162): dari ditawarkan sampai pembelian ulang 30/60/90 hari, dibanding toko lain yang mulai membeli sendiri, dan pengusulnya.
 * Caller: ./Pelanggan (pemegang pelanggan.semua_divisi). Dependensi: GET /api/pelanggan?hasil=1, components/fiori. Main Functions: Hasil (default). Side Effects: HTTP.
 */
"use client";

import { EmptyState, ErrorState, ListItem, ResponsiveTable, Section, Skeleton } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { HasilPeluang, HasilPengusul } from "@/lib/form-kontrol/peluang-db";
import { JENDELA_ULANG } from "@/lib/pelanggan/aturan";
import { angka, Ket, rp, UL, URL_PEL } from "./bersama";

const muat = () => baca(`${URL_PEL}?hasil=1`, (j) => j as unknown as { rows: HasilPeluang[]; pengusul: HasilPengusul[] }, "Hasil peluang gagal dimuat.");
/** "3 dari 4 (75%)"; belum ada yang umurnya cukup = kalimat, bukan 0%. */
const bagian = (u: number, m: number) => (m === 0 ? "Belum cukup umur" : `${angka(u)} dari ${angka(m)} (${Math.round((u / m) * 100)}%)`);
const ulang = (x: HasilPeluang | HasilPeluang["banding"], n: (typeof JENDELA_ULANG)[number]) => bagian(x[`ulang${n}`], x[`matang${n}`]);
export default function Hasil() {
    const [load, lagi] = useLoad(muat), d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="Hasil peluang belum bisa ditampilkan" message={load.error} onRetry={lagi} /> : <Skeleton rows={6} label="Memuat hasil peluang" />;
    return (
        <>
            <Section id="hasil" title="Hasil per principal" subtitle="Peluang 5 bulan terakhir">
                <div className="fi-sect-in"><p className="fi-small fi-muted" style={{ margin: 0 }}>Berhasil berarti sudah ada fakturnya. Omzetnya sudah termasuk omzet Sales, jadi jangan dijumlahkan lagi.</p>
            <details><summary>Cara hitung</summary><p className="fi-small">Pembelian ulang hanya dihitung dari toko yang umurnya sudah melewati 30, 60, atau 90 hari. Pembandingnya toko lain yang mulai membeli principal itu tanpa lewat daftar peluang.</p></details></div>
                {d.rows.length === 0 ? <EmptyState title="Belum ada peluang" message="Daftar peluang dibuat otomatis tiap awal bulan." /> : <ResponsiveTable<HasilPeluang> title="Principal" count={d.rows.length} rows={d.rows} rowKey={(r) => r.principle} empty={{ title: "Belum ada peluang" }}
                    columns={[{ key: "p", header: "Principal", cell: (r) => <b>{r.principle}</b> }, { key: "n", header: "Peluang", align: "end", cell: (r) => <span className="fi-tnum">{angka(r.peluang)}</span> }, { key: "t", header: "Ditawarkan", align: "end", cell: (r) => <span className="fi-tnum">{angka(r.ditawarkan)}</span> },
                        { key: "b", header: "Berhasil", align: "end", cell: (r) => <span className="fi-tnum">{angka(r.berhasil)}</span> }, ...JENDELA_ULANG.map((n) => ({ key: `u${n}`, header: `Beli lagi ${n} hari`, secondary: n !== 30, cell: (r: HasilPeluang) => <>{ulang(r, n)}<Ket>Pembanding: {ulang(r.banding, n)}</Ket></> })),
                        { key: "o", header: "Omzet 90 hari pertama", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{rp(r.omzet)}</span> }]}
                    mobileItem={(r) => <ListItem nama={r.principle} amount={rp(r.omzet)} title={`${angka(r.berhasil)} berhasil dari ${angka(r.peluang)} peluang, ${angka(r.ditawarkan)} ditawarkan`} meta={`Beli lagi 30 hari: ${ulang(r, 30)}. Pembanding: ${ulang(r.banding, 30)}`} />} />}
            </Section>
            <Section id="pengusul" title="Yang mengusulkan peluang" subtitle={d.pengusul.length ? `${angka(d.pengusul.length)} orang` : undefined}>
                {d.pengusul.length === 0 ? <EmptyState title="Belum ada usulan" message="Usulan dibuat dari halaman toko." /> : <ul aria-label="Yang mengusulkan peluang" style={UL}>{d.pengusul.map((p) => <li key={p.nama}><ListItem nama={p.nama} title={`${angka(p.usulan)} usulan, ${angka(p.berhasil)} sudah menjadi faktur`} /></li>)}</ul>}
            </Section>
        </>
    );
}
