/*
 * Tujuan: Banding laporan saldo principal dengan catatan kita (owner Q246): unggah berkas, periksa arah tandanya, lalu lihat yang beda tanggal, beda nilai, tertulis dua kali, atau hanya ada di satu pihak.
 * Caller: ./Rincian. Dependensi: POST /api/dana aksi laporan|batal_laporan, lib/kas/mutasi (uraiRekening), xlsx. Main Functions: Laporan (default), Unggah, Hasil. Side Effects: HTTP; membaca berkas pilihan petugas.
 */
"use client";

import { useState } from "react";
import { DialogIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianRupiah, rentang } from "@/app/(dashboard)/kas-bank/bersama";
import { Button, DaftarNilai, EmptyState, MessageStrip, Section, StatusBadge, type BarisNilai } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { BATAS, type BarisDana } from "@/lib/dana/aturan";
import type { BarisSumber, LaporanIni } from "@/lib/dana/lihat";
import { uraiRekening, type Sel, type Uraian } from "@/lib/kas/mutasi";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angka, arah, tindak, type Hak } from "./bersama";

export default function Laporan({ s, laporan, hak, hariIni, jaga, onJadi }: { s: BarisSumber; laporan: LaporanIni[]; hak: Hak; hariIni: string; jaga: Jaga; onJadi: (t: string) => void }) {
    const [unggah, setUnggah] = useState(false), [hapus, setHapus] = useState<LaporanIni | null>(null), [pilih, setPilih] = useState(laporan[0]?.id ?? ""), l = laporan.find((x) => x.id === pilih) ?? laporan[0], tombol = hak.catat ? <Button onClick={() => setUnggah(true)}>Unggah laporan</Button> : undefined;
    return (
        <Section title="Laporan principal" subtitle="Dibandingkan dengan buku dana di atas" actions={laporan.length ? tombol : undefined}>
            {!l ? <EmptyState title="Belum ada laporan yang dibandingkan" message={`Unggah laporan saldo dari ${s.namaPrincipal}, Excel atau CSV, untuk mencari yang berbeda.`} action={tombol} /> : <div className="fi-sect-in grid gap-4">
                {laporan.length > 1 && <div style={{ maxWidth: 360 }}><FormField label="Laporan">{(a) => <select {...a} className="fi-input" value={l.id} onChange={(e) => setPilih(e.target.value)}>{laporan.map((x) => <option key={x.id} value={x.id}>{rentang(x.dari, x.sampai)}, {x.nama}</option>)}</select>}</FormField></div>}
                <Hasil l={l} />
                <p className="fi-small fi-muted" style={{ margin: 0, overflowWrap: "anywhere" }}>{l.nama}, diunggah {l.olehNama} {waktuWita(l.pada)}. {hak.catat && <Button variant="tertiary" onClick={() => setHapus(l)}>Hapus laporan ini</Button>}</p>
            </div>}
            {unggah && <Unggah s={s} hariIni={hariIni} jaga={jaga} onTutup={() => setUnggah(false)} onJadi={(t) => { setUnggah(false); onJadi(t); }} />}
            <ConfirmDialog open={hapus !== null} onClose={() => setHapus(null)} title="Hapus laporan ini?" description="Bandingannya tidak tampil lagi. Buku dana kita tidak berubah." facts={hapus ? [["Berkas", hapus.nama], ["Tanggal", rentang(hapus.dari, hapus.sampai)]] : []} factsAlign="start" confirmLabel="Hapus laporan" cancelLabel="Kembali" tone="negative" onConfirm={async () => { await tindak("batal_laporan", { id: hapus!.id }); setHapus(null); onJadi("Laporan dihapus."); }} />
        </Section>
    );
}

const MAKS = 30;
function Hasil({ l }: { l: LaporanIni }) {
    const b = l.banding, beda = b.bedaTanggal.length + b.bedaNilai.length + b.ganda.length + b.tidakDiKita.length + b.tidakDiPrincipal.length, selisih = l.saldoAkhir === null ? null : l.saldoAkhir - l.saldoKita, sama = selisih !== null && Math.abs(selisih) <= BATAS.rupiah;
    const punya = (x: BarisDana, i: number): BarisNilai => ({ key: String(i), nama: x.ket || "Tanpa keterangan", ket: tanggalWita(x.tanggal), nilai: arah(x.nilai) });
    const bagian: { judul: string; ket: string; isi: BarisNilai[] }[] = [
        { judul: "Tidak ada di catatan kita", ket: "Principal mencatatnya, buku kita belum.", isi: b.tidakDiKita.map(punya) }, { judul: "Tidak ada di laporan principal", ket: "Buku kita mencatatnya, principal belum.", isi: b.tidakDiPrincipal.map((x) => ({ key: x.id, nama: x.nomor, ket: `${tanggalWita(x.tanggal)}. ${x.ket}`, nilai: arah(x.nilai) })) },
        { judul: "Nilainya berbeda", ket: "Nomornya sama, rupiahnya tidak.", isi: b.bedaNilai.map((x, i) => ({ key: String(i), nama: x.kita.nomor, ket: `Principal ${rupiah(x.laporan.nilai)}, kita ${rupiah(x.kita.nilai)}`, nilai: `Selisih ${rupiah(Math.abs(x.selisih))}` })) }, { judul: "Tertulis dua kali di laporan principal", ket: "Baris yang sama persis.", isi: b.ganda.map(punya) },
        { judul: "Tanggalnya berbeda", ket: "Nilainya sama, tidak mengubah saldo akhir.", isi: b.bedaTanggal.map((x, i) => ({ key: String(i), nama: x.kita.nomor || x.laporan.ket, ket: `Principal ${tanggalWita(x.laporan.tanggal)}, kita ${tanggalWita(x.kita.tanggal)}`, nilai: rupiah(Math.abs(x.kita.nilai)), ketNilai: `${angka(x.hari)} hari` })) },
    ].filter((x) => x.isi.length);
    return <>
        <DaftarNilai label="Hasil banding" items={[{ key: "p", nama: "Saldo menurut principal", ket: tanggalWita(l.sampai), nilai: l.saldoAkhir === null ? "Tidak ditulis" : rupiah(l.saldoAkhir) }, { key: "k", nama: "Saldo menurut buku kita", ket: tanggalWita(l.sampai), nilai: rupiah(l.saldoKita) }, ...(selisih === null ? [] : [{ key: "s", nama: "Selisih", nilai: sama ? "Tidak ada" : rupiah(Math.abs(selisih)), nada: sama ? "pos" as const : "neg" as const }]), { key: "c", nama: "Baris yang cocok", nilai: `${angka(b.cocok)} dari ${angka(l.baris)}` }]} />
        {!beda && <div><StatusBadge tone="pos">Semua baris cocok</StatusBadge></div>}
        {bagian.map((x) => <div key={x.judul}><h3 className="fi-title-3" style={{ margin: 0 }}>{x.judul} ({angka(x.isi.length)})</h3><p className="fi-small fi-muted" style={{ margin: "2px 0 4px" }}>{x.ket}</p><DaftarNilai label={x.judul} items={x.isi.slice(0, MAKS)} />{x.isi.length > MAKS && <p className="fi-small fi-muted" style={{ margin: 0 }}>{angka(x.isi.length - MAKS)} baris lain tampil sesudah yang ini beres.</p>}</div>)}
    </>;
}

/** Lembar dengan baris terbanyak. CSV dibaca sebagai teks supaya 03/04 tidak dibalik menjadi 4 Maret. */
async function bacaLembar(berkas: File): Promise<Sel[][]> {
    const XLSX = await import("xlsx"), wb = XLSX.read(await berkas.arrayBuffer(), { type: "array", raw: /\.(csv|txt)$/i.test(berkas.name) });
    return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<Sel[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false })).sort((a, b) => b.length - a.length)[0] ?? [];
}
function Unggah({ s, hariIni, jaga, onTutup, onJadi }: { s: BarisSumber; hariIni: string; jaga: Jaga; onTutup: () => void; onJadi: (t: string) => void }) {
    const [id] = useState(() => crypto.randomUUID()), [nama, setNama] = useState(""), [u, setU] = useState<Uraian | null>(null), [balik, setBalik] = useState(false), [saldo, setSaldo] = useState(""), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false);
    async function ambil(f: File | undefined) {
        setU(null); setSalah(""); setNama(f?.name ?? ""); setBalik(false); setSaldo("");
        if (!f) return;
        setSibuk(true);
        try {
            const h = uraiRekening(await bacaLembar(f), Number(hariIni.slice(0, 4)));
            if (!h || !h.baris.length) setSalah("Kolomnya tidak dikenali. Berkasnya perlu kolom tanggal, keterangan, dan nilai atau debit dan kredit.");
            else { setU(h); if (h.saldoAkhir !== null) setSaldo(angka(h.saldoAkhir)); }
        } catch { setSalah("Berkasnya tidak bisa dibuka. Simpan sebagai Excel atau CSV, lalu coba lagi."); }
        setSibuk(false);
    }
    const baris = (u?.baris ?? []).filter((x) => x.nilai !== 0).map((x): BarisDana => ({ tanggal: x.tanggal, ket: x.ket.slice(0, 300), nilai: balik ? -x.nilai : x.nilai })), hari = baris.map((x) => x.tanggal).sort(), polos = saldo.trim().replace(/^-/, ""), n = angkaIsian(polos), akhir = !saldo.trim() ? null : n === null ? undefined : saldo.trim().startsWith("-") ? -n : n;
    const [masuk, keluar] = [baris.filter((x) => x.nilai > 0), baris.filter((x) => x.nilai < 0)], jumlah = (x: readonly BarisDana[]) => rupiah(Math.abs(x.reduce((t, y) => t + y.nilai, 0)));
    return (
        <DialogIsian jaga={jaga} terisi={u !== null} open onClose={onTutup} title="Unggah laporan principal" description={`${s.nama}. Excel atau CSV dengan kolom tanggal, keterangan, dan nilai atau debit dan kredit.`} confirmLabel="Bandingkan"
            confirmDisabled={sibuk ? "Sedang membaca berkas" : !u ? "Pilih berkasnya" : !baris.length ? "Tidak ada baris yang bernilai" : baris.length > BATAS.laporan ? `Lebih dari ${angka(BATAS.laporan)} baris` : hari[hari.length - 1] > hariIni ? "Ada tanggal yang melewati hari ini" : akhir === undefined ? "Saldo akhirnya bukan angka" : undefined}
            facts={u && baris.length ? [["Tanggal", rentang(hari[0], hari[hari.length - 1])], ["Dana masuk", `${jumlah(masuk)}, ${angka(masuk.length)} baris`], ["Dana keluar", `${jumlah(keluar)}, ${angka(keluar.length)} baris`]] : undefined}
            onConfirm={async () => { await tindak("laporan", { id, sumberId: s.id, nama, saldoAkhir: akhir, baris }); onJadi("Laporan principal dibandingkan."); }}>
            <FormField label="Berkas" required>{(a) => <input {...a} type="file" accept=".xlsx,.xls,.csv" className="fi-input" onChange={(e) => void ambil(e.target.files?.[0])} />}</FormField>
            <div role="status">{sibuk && <span className="fi-small fi-muted">Membaca berkas...</span>}</div>
            {salah && <MessageStrip tone="neg" title="Berkasnya belum bisa dipakai.">{salah}</MessageStrip>}
            {u && <>
                {u.dilewati > 0 && <MessageStrip tone="warn" title={`${angka(u.dilewati)} baris tidak terbaca.`}>Tanggal atau nilainya tidak dikenali, jadi baris itu tidak ikut dibandingkan.</MessageStrip>}
                <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Baris pertama, pastikan arahnya benar</legend>
                    <DaftarNilai label="Baris pertama" items={baris.slice(0, 4).map((x, i) => ({ key: String(i), nama: x.ket || "Tanpa keterangan", ket: tanggalWita(x.tanggal), nilai: arah(x.nilai) }))} />
                    <label className="fi-check"><input type="checkbox" checked={balik} onChange={(e) => setBalik(e.target.checked)} /> Arahnya terbalik, tukar masuk dan keluar</label></fieldset>
                <IsianRupiah label="Saldo akhir menurut principal (Rp)" help="Kosongkan bila tidak tertulis di laporannya." nilai={saldo} onUbah={setSaldo} />
            </>}
        </DialogIsian>
    );
}
