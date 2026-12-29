/*
 * Tujuan: Tab Telepon Toko (owner 29 Des 2026): nomor toko yang sudah dipastikan Sales, toko yang belum punya nomor beserta alasannya, dan nomor yang dipakai beberapa toko. Bisa diunduh ke Excel.
 * Caller: ../FormKontrol.tsx. Dependensi: GET /api/form-kontrol/telepon, components/fiori, xlsx. Main Functions: TabTelepon. Side Effects: HTTP baca, unduhan berkas.
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import { Button, EmptyState, ErrorState, ListItem, ResponsiveTable, Section, Skeleton } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import type { BarisTelepon } from "@/lib/form-kontrol/telepon-db";
import { labelAlasanTelepon, teksTelepon } from "@/lib/form-kontrol/telepon";
import { namaSaja } from "@/lib/nama";
import { tanggalWita } from "@/lib/tampil";
import { ambilJson, sebabGagal } from "../lapangan";
import { hariIniWita } from "../shared";

const PILIHAN = { belum: "Belum ada nomor", sudah: "Sudah ada nomor", sama: "Dipakai beberapa toko" } as const;
type Pilihan = keyof typeof PILIHAN;
const cocok = (r: BarisTelepon, p: Pilihan) => (p === "belum" ? r.nomor === null : p === "sudah" ? r.nomor !== null : r.sama > 0);
const angka = (n: number) => n.toLocaleString("id-ID");
const Nomor = ({ n }: { n: string }) => <a href={`tel:${n}`} className="fi-tnum">{teksTelepon(n)}</a>;
const ket = (r: BarisTelepon) => (r.nomor ? `${r.oleh ?? ""}, ${tanggalWita(r.pada)}` : r.belum ? labelAlasanTelepon(r.belum) : "Belum ditanyakan");

async function unduh(rows: readonly BarisTelepon[]) {
    const XLSX = await import("xlsx"), wb = XLSX.utils.book_new();
    // Nomor sebagai teks: angka 0 di depannya tidak boleh hilang di Excel.
    const ws = XLSX.utils.json_to_sheet(rows.map((r) => ({ "Kode toko": r.kode, "Nama toko": r.nama, Kota: r.kota ?? "", "Nomor telepon": r.nomor ?? "", "Dicatat oleh": r.oleh ?? "", "Tanggal": r.pada ?? "", "Belum dapat karena": r.belum ? labelAlasanTelepon(r.belum) : "",
        "Toko lain bernomor sama": r.sama, Principal: r.principal.join(", "), Sales: r.sales.map((s) => namaSaja(s)).join(", ") })));
    ws["!cols"] = [14, 34, 16, 18, 24, 12, 28, 14, 40, 40].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, "Telepon toko");
    XLSX.writeFile(wb, `Telepon toko ${hariIniWita()}.xlsx`);
}

export default function TabTelepon() {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<BarisTelepon[]>> => {
        const r = await ambilJson("/api/form-kontrol/telepon");
        return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data.rows as BarisTelepon[] } : { status: "galat", error: sebabGagal(r.status) };
    }, []));
    const [pilih, setPilih] = useState<Pilihan>("belum"), [principal, setPrincipal] = useState(""), [cari, setCari] = useState(""), [sibuk, setSibuk] = useState(false);
    const semua = load.data, daftar = useMemo(() => [...new Set((semua ?? []).flatMap((r) => r.principal))].sort(), [semua]);
    const lingkup = useMemo(() => { const q = cari.trim().toUpperCase(); return (semua ?? []).filter((r) => (!principal || r.principal.includes(principal)) && (!q || r.nama.toUpperCase().includes(q) || r.kode.toUpperCase().includes(q))); }, [semua, principal, cari]);
    const rows = useMemo(() => lingkup.filter((r) => cocok(r, pilih)), [lingkup, pilih]), { tampil, lagi } = useSebagian<BarisTelepon>(rows, `${pilih}|${principal}|${cari}`);
    if (!semua) return load.status === "galat" ? <ErrorState title="Telepon toko gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat telepon toko" />;
    if (semua.length === 0) return <EmptyState title="Belum ada toko" message="Daftar ini berisi toko di JKS yang sedang berjalan." />;
    return (
        <Section id="telepon" title="Telepon toko" subtitle={`${angka(semua.filter((r) => r.nomor).length)} dari ${angka(semua.length)} toko sudah ada nomornya`}
            actions={<Button busy={sibuk} disabled={lingkup.length === 0} disabledReason={lingkup.length ? undefined : "Tidak ada toko yang cocok"} onClick={() => { setSibuk(true); void unduh(lingkup).finally(() => setSibuk(false)); }}>Unduh Excel ({angka(lingkup.length)} toko)</Button>}>
            <div className="fi-sect-in">
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Nomor dipastikan Sales pada kunjungan pertama ke toko, dan belum ditulis ke Accurate.</p>
                <div className="fi-formgrid">
                    <FormField label="Cari toko">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                    {daftar.length > 1 && <FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principal} onChange={(e) => setPrincipal(e.target.value)}><option value="">Semua principal</option>{daftar.map((p) => <option key={p} value={p}>{p}</option>)}</select>}</FormField>}
                </div>
                <div><div className="fi-segs" role="group" aria-label="Keadaan nomor">{(Object.keys(PILIHAN) as Pilihan[]).map((p) => <button key={p} type="button" aria-pressed={pilih === p} onClick={() => setPilih(p)}>{PILIHAN[p]} ({angka(lingkup.filter((r) => cocok(r, p)).length)})</button>)}</div></div>
            </div>
            <ResponsiveTable<BarisTelepon> title={PILIHAN[pilih]} count={rows.length} rows={tampil} rowKey={(r) => r.kode} empty={{ title: "Tidak ada toko di kelompok ini" }}
                columns={[{ key: "toko", header: "Toko", cell: (r) => <>{r.nama}<span className="fi-codes">{r.kode}{r.kota ? `, ${r.kota}` : ""}</span></> },
                    { key: "nomor", header: "Nomor", cell: (r) => <>{r.nomor ? <Nomor n={r.nomor} /> : "-"}{r.sama > 0 && <span className="fi-small fi-muted" style={{ display: "block" }}>Sama dengan {angka(r.sama)} toko lain</span>}</> },
                    { key: "ket", header: "Keterangan", cell: ket }, { key: "sales", header: "Sales", secondary: true, cell: (r) => r.sales.map((s) => namaSaja(s)).join(", ") }]}
                mobileItem={(r) => <ListItem nama={r.nama} amount={r.nomor ? <Nomor n={r.nomor} /> : undefined} title={ket(r)} meta={`${r.kode}${r.sama > 0 ? `, sama dengan ${angka(r.sama)} toko lain` : ""}`} />} />
            {lagi}
        </Section>
    );
}
