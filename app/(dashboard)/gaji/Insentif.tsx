/*
 * Tujuan: Hak insentif tiap bulan (owner Q378, Q395-Q404): nilainya dari Insentif Sales, dimasukkan ke gaji, dibagi bila salesnya berganti, dan selisih sesudah dibayar diputuskan orang. Hak bulan lalu yang tertunda disebut supaya tidak terlupa.
 * Caller: ./Gaji. Dependensi: GET ?bagian=insentif|tertinggal, POST setujuHak|lepasHak|selisih|tautkan /api/gaji, ./BagiHak. Main Functions: Insentif (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { FilterBar, FormField } from "@/components/fiori/interactive";
import { CARA_BAGI, HAK_SIAP, STATUS_HAK, namaBulan, type StatusHak } from "@/lib/gaji/aturan";
import type { BarisHak } from "@/lib/gaji/insentif";
import type { isiInsentif } from "@/lib/gaji/lihat";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import BagiHak from "./BagiHak";
import { FormTeks } from "./Orang";
import { Uang, angkaUang, naikTurun, tindak, useGaji, type Bentuk, type Dasar, type Umum } from "./bersama";

export type IsiInsentif = Awaited<ReturnType<typeof isiInsentif>> & Umum;
type Dialog = { jenis: "masuk"; rows: BarisHak[] } | { jenis: "bagi" | "lepas" | "selisih" | "tautkan"; r: BarisHak };
/** Memuat bulannya, supaya centang satu bulan tidak terbawa ke bulan lain. */
export const kunciBaris = (r: BarisHak) => `${r.kode}|${r.principle}|${r.tahun}-${r.bulan}`, namaHak = (r: BarisHak) => `${r.nama}${r.principle === "-" ? "" : `, ${r.principle}`}`, isiHak = (r: BarisHak) => ({ kode: r.kode, principle: r.principle, tahun: r.tahun, bulan: r.bulan });
export const NADA_HAK: Record<StatusHak, Tone> = { sementara: "neu", dukungan: "warn", tutup: "warn", periksa: "info", setuju: "info", siap: "pos", dibayar: "pos", koreksi: "neg", tidak: "neu" };
const PERAN = { sales: "Sales", spv: "SPV", sm: "SM" } as const, bulanLalu = (b: string, n: number) => { const i = Number(b.slice(0, 4)) * 12 + Number(b.slice(5)) - 1 - n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`; };
export default function Insentif({ bulan, kabar, jaga, buka }: Dasar & { bulan: string }) {
    const kini = hariIniWita().slice(0, 7), pilihBulan = /^\d{4}-\d{2}$/.test(bulan) && bulan <= kini ? bulan : kini, [load, ulang] = useGaji<IsiInsentif>({ bagian: "insentif", bulan: pilihBulan }), d = load.data;
    const [cari, setCari] = useState(""), [status, setStatus] = useState<StatusHak | "">(""), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [di, setDi] = useState<Dialog | null>(null);
    // Yang belum menghasilkan disembunyikan lebih dulu, tetapi bisa dibuka lewat Keadaan.
    const q = cari.trim().toUpperCase(), rows = (d?.rows ?? []).filter((r) => (status ? r.status === status : r.status !== "tidak" || q !== "") && (!q || [r.nama, r.kode, r.principle, r.pemilik?.nama ?? ""].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${pilihBulan}|${q}|${status}`);
    const dua = Array.from({ length: 12 }, (_, i) => bulanLalu(kini, i)), pilihan = <div style={{ maxWidth: 360 }}><Pilih label="Insentif bulan" isi={[...(dua.includes(pilihBulan) ? [] : [pilihBulan]), ...dua].map((b) => [b, namaBulan(b)] as const)} nilai={pilihBulan} onUbah={(b) => buka({ bagian: "insentif", bulan: b })} /></div>;
    if (!d) return <div className="grid gap-4">{pilihan}<Tunggu load={load} ulang={ulang} label="Insentif" /></div>;
    const { hak } = d, tutup = () => setDi(null), jadi = (x: string) => { tutup(); setPilih(new Set()); kabar(x); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi }, reset = () => { setCari(""); setStatus(""); };
    const siap = (r: BarisHak) => hak.periksa && !d.gagal && HAK_SIAP.includes(r.status) && r.pemilik !== null && r.pemilik.id !== hak.karyawan && r.nilai > 0, terpilih = rows.filter((r) => pilih.has(kunciBaris(r)) && siap(r)), perlu = rows.filter((r) => r.status === "periksa" && siap(r));
    const ringkas = (Object.keys(STATUS_HAK) as StatusHak[]).map((s) => ({ s, rows: d.rows.filter((r) => r.status === s) })).filter((x) => x.rows.length), tanpaOrang = d.rows.filter((r) => !r.pemilik && r.nilai > 0 && !r.lunas).length, lencana = (r: BarisHak) => <StatusBadge tone={NADA_HAK[r.status]}>{STATUS_HAK[r.status]}</StatusBadge>;
    return (
        <div className="grid gap-4">
            {pilihan}
            <Tunggu load={load} ulang={ulang} label="Insentif" />
            {d.gagal && <MessageStrip tone="neg" title="Nilainya belum bisa dipakai.">Ketentuan insentif gagal dibaca. Muat ulang sebentar lagi.</MessageStrip>}
            <Section title={`Insentif ${d.nama}`} subtitle={d.sisaHari ? `Masih berjalan, sisa ${angka(d.sisaHari)} hari kerja` : "Hitungan Insentif Sales yang berlaku sekarang"}>
                <div className="fi-sect-in">{ringkas.length ? <DaftarNilai label="Ringkasan tiap keadaan" items={ringkas.map((x) => ({ key: x.s, nama: STATUS_HAK[x.s], ket: `${angka(x.rows.length)} hak`, nilai: x.s === "tidak" ? undefined : uang(x.rows.reduce((n, r) => n + r.nilai, 0)) }))} /> : <Catatan>Belum ada target atau penjualan yang diimpor untuk bulan ini.</Catatan>}</div>
            </Section>
            {tanpaOrang > 0 && <MessageStrip tone="warn" title={`${angka(tanpaOrang)} insentif belum tahu penerimanya.`}>Kodenya belum dihubungkan ke data karyawan, jadi belum bisa masuk gaji.</MessageStrip>}
            {d.rows.length > 0 && <FilterBar title="Penerima" activeCount={Number(status !== "")} onReset={reset} search={<FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama, kode, atau principal" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>}
                fields={<Pilih label="Keadaan" wajib={false} kosong="Semua yang bernilai" isi={ringkas.map((x) => [x.s, `${STATUS_HAK[x.s]} (${angka(x.rows.length)})`] as const)} nilai={status} onUbah={(v) => setStatus(v as StatusHak | "")} />} chips={status ? [{ label: STATUS_HAK[status], onRemove: () => setStatus("") }] : []} />}
            {d.rows.length > 0 && <ResponsiveTable title={terpilih.length ? `${angka(terpilih.length)} dipilih` : "Daftar insentif"} count={rows.length} rows={tampil} rowKey={kunciBaris} rowLabel={(r) => `Pilih ${namaHak(r)}`} {...(hak.periksa ? { selected: pilih, onSelectedChange: setPilih, selectableRow: siap } : {})}
                actions={terpilih.length ? <Button variant="primary" onClick={() => setDi({ jenis: "masuk", rows: terpilih })}>Masukkan ke gaji ({angka(terpilih.length)})</Button> : perlu.length ? <Button onClick={() => setPilih(new Set(perlu.map(kunciBaris)))}>Pilih yang siap diperiksa ({angka(perlu.length)})</Button> : undefined}
                empty={{ title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau pilih keadaan lain.", action: <Button onClick={reset}>Hapus filter</Button> }}
                columns={[
                    { key: "nama", header: "Nama", cell: (r) => <>{r.pemilik?.nama ?? r.nama}<div className="fi-small fi-muted">{r.pemilik ? r.kode : `${r.kode}, belum dihubungkan`}</div></> },
                    { key: "principal", header: "Principal", cell: (r) => (r.principle === "-" ? PERAN[r.peran] : r.principle) },
                    { key: "nilai", header: "Insentif", align: "end", cell: (r) => uang(r.nilai) },
                    { key: "status", header: "Keadaan", cell: (r) => <>{lencana(r)}{r.beda !== 0 && <div className="fi-small fi-muted">{naikTurun(r.beda)} sesudah dibayar</div>}</> },
                ]}
                rincian={{ nama: namaHak, isi: (r) => <Rincian r={r} hak={hak} onDialog={(jenis) => setDi({ jenis, r })} /> }}
                mobileItem={(r) => <ListItem nama={r.pemilik?.nama ?? r.nama} amount={uang(r.nilai)} title={r.principle === "-" ? PERAN[r.peran] : r.principle} meta={r.pemilik ? r.kode : `${r.kode}, belum dihubungkan`} badge={lencana(r)} />} />}
            {lagi}
            <Tertinggal bulan={pilihBulan} buka={buka} />
            {di?.jenis === "masuk" && <FormMasuk {...form} rows={di.rows} d={d} />}
            {di?.jenis === "bagi" && <BagiHak {...form} r={di.r} d={d} />}
            {di?.jenis === "selisih" && <FormSelisih {...form} r={di.r} d={d} />}
            {di?.jenis === "tautkan" && <FormTautkan {...form} r={di.r} d={d} />}
            {di?.jenis === "lepas" && <FormTeks {...form} judul={`Keluarkan insentif ${namaHak(di.r)} dari gaji?`} ket="Sesudah ini haknya bisa dimasukkan lagi, dibagi ulang, atau dibayar di Insentif Sales." label="Alasan" semula="" tombol="Keluarkan" maks={200} kirim={async (alasan) => { await tindak("lepasHak", { ...isiHak(di.r), alasan }); return "Insentifnya sudah dikeluarkan dari gaji. Hitung ulang gajiannya."; }} />}
        </div>
    );
}
function Rincian({ r, hak, onDialog }: { r: BarisHak; hak: IsiInsentif["hak"]; onDialog: (j: "bagi" | "lepas" | "selisih" | "tautkan") => void }) {
    const angkaSyarat = (n: number, s: "rupiah" | "angka") => (s === "rupiah" ? uang(n) : angka(Math.round(n * 100) / 100)), diGaji = r.bagian.some((b) => b.status === "gaji" && !b.terkunci), bebas = !r.bagian.length && !r.lunas, milik = r.pemilik !== null && r.pemilik.id === hak.karyawan;
    return (
        <div className="grid gap-3">
            {r.bagian.length > 0 && <DaftarNilai label={`Penerima insentif ${namaHak(r)}`} items={r.bagian.map((b) => ({ key: b.id, nama: b.nama, ket: `Gaji ${namaBulan(b.periode)}${b.cara === "penuh" ? "" : `, dibagi ${CARA_BAGI[b.cara].toLowerCase()}`}`, nilai: uang(b.bruto), ketNilai: `PPh ${uang(b.pph)}` }))} />}
            {r.lunas && <Catatan>Dibayar di Insentif Sales {uang(r.lunas.nilai)}{r.lunas.tanggal ? ` pada ${tanggalWita(r.lunas.tanggal)}` : ""}.</Catatan>}
            {bebas && r.nilai > 0 && <Catatan>Dipotong PPh {uang(r.pph)}, jadi yang diterima {uang(r.nilai - r.pph)}.</Catatan>}
            {r.gabungan.length > 0 && <Catatan>Termasuk penjualan kode {r.gabungan.join(", ")}.</Catatan>}
            {r.syarat.length > 0 && <DaftarNilai label={`Yang masih kurang untuk ${namaHak(r)}`} items={r.syarat.map((s) => ({ key: s.nama, nama: s.nama, ket: `${angkaSyarat(s.capai, s.satuan)} dari ${angkaSyarat(s.perlu, s.satuan)}`, nilai: s.kurang ? `Kurang ${angkaSyarat(s.kurang, s.satuan)}` : "Cukup", nada: s.kurang ? undefined : "pos" as const }))} />}
            {r.status === "koreksi" && diGaji && <Catatan>Hitungannya berubah sebelum gajinya disahkan. Keluarkan dari gaji, lalu masukkan lagi dengan nilai yang baru.</Catatan>}
            {milik && hak.periksa && <Catatan>Ini insentif Anda sendiri, jadi diputuskan orang lain.</Catatan>}
            <span className="fi-btnrow fi-btnrow--teks">
                {hak.periksa && !milik && r.status === "koreksi" && !diGaji && <Button onClick={() => onDialog("selisih")}>Putuskan selisihnya</Button>}
                {hak.periksa && hak.sahkan && !milik && bebas && r.nilai > 0 && HAK_SIAP.includes(r.status) && <Button onClick={() => onDialog("bagi")}>Bagi ke beberapa orang</Button>}
                {hak.kelola && bebas && <Button variant={r.pemilik ? "tertiary" : "secondary"} onClick={() => onDialog("tautkan")}>{r.pemilik ? "Ganti orangnya" : "Hubungkan ke karyawan"}</Button>}
                {hak.periksa && r.bagian.length > 0 && r.bagian.every((b) => b.status === "gaji" && !b.terkunci) && <Button variant="tertiary" onClick={() => onDialog("lepas")}>Keluarkan dari gaji</Button>}
            </span>
        </div>
    );
}
/** Dimuat tersendiri: tiga bulan dihitung ulang, dan daftar utamanya tidak perlu menunggu. */
function Tertinggal({ bulan, buka }: { bulan: string; buka: Dasar["buka"] }) {
    const [load, ulang] = useGaji<{ rows: BarisHak[] }>({ bagian: "tertinggal", bulan }), per = new Map<string, BarisHak[]>();
    for (const r of load.data?.rows ?? []) { const b = `${r.tahun}-${String(r.bulan).padStart(2, "0")}`; per.set(b, [...(per.get(b) ?? []), r]); }
    if (load.data && !per.size) return null;
    return (
        <Section title="Belum selesai dari bulan sebelumnya" subtitle="Tiga bulan ke belakang">
            <Tunggu load={load} ulang={ulang} label="Insentif bulan sebelumnya" />
            {per.size > 0 && <ul style={POLOS}>{[...per].map(([b, rows]) => <Baris key={b} judul={namaBulan(b)} ket={(Object.keys(STATUS_HAK) as StatusHak[]).map((s) => [s, rows.filter((r) => r.status === s).length] as const).filter(([, n]) => n).map(([s, n]) => `${angka(n)} ${STATUS_HAK[s].toLowerCase()}`).join(", ")} lencana={<b className="fi-tnum">{uang(rows.reduce((n, r) => n + r.nilai, 0))}</b>}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "insentif", bulan: b })}>Buka {namaBulan(b)}</Button></span></Baris>)}</ul>}
        </Section>
    );
}
/** Gajian yang bisa menerima hak bulan itu: bulannya sama atau sesudahnya. */
export const PilihGajian = ({ d, nilai, onUbah }: { d: IsiInsentif; nilai: string; onUbah: (v: string) => void }) => { const b = `${d.tahun}-${String(d.bulan).padStart(2, "0")}`, isi = d.periode.filter((p) => p.bulan >= b); return <Pilih label="Masuk ke gaji bulan" isi={isi.map((p) => [p.id, p.nama] as const)} help={isi.length ? undefined : `Belum ada gajian ${d.nama} atau sesudahnya. Buka dulu di bagian Gajian.`} nilai={nilai} onUbah={onUbah} />; };
export const ALASAN_BELUM = (rows: readonly BarisHak[]) => { const n = (s: StatusHak) => rows.filter((r) => r.status === s).length; return [n("dukungan") && `${angka(n("dukungan"))} masih menunggu dukungan principal`, n("tutup") && `${angka(n("tutup"))} penjualannya belum lengkap sebulan`].filter(Boolean).join(", "); };
function FormMasuk({ rows, d, jaga, onTutup, onJadi }: Bentuk & { rows: BarisHak[]; d: IsiInsentif }) {
    const [f, setF] = useState({ periodeId: "", alasan: "" }), belum = ALASAN_BELUM(rows), jumlah = rows.reduce((n, r) => n + r.nilai, 0), pph = rows.reduce((n, r) => n + r.pph, 0);
    return (
        <DialogIsian jaga={jaga} terisi={f.periodeId !== "" || f.alasan !== ""} open onClose={onTutup} title={`Masukkan ${rows.length === 1 ? `insentif ${namaHak(rows[0])}` : `${angka(rows.length)} insentif`} ke gaji?`} description="Sesudah ini tidak bisa lagi dibayar di Insentif Sales, supaya tidak terbayar dua kali." confirmLabel="Masukkan ke gaji" cancelLabel="Kembali"
            facts={[["Jumlah insentif", uang(jumlah)], ["PPh", uang(pph)], ["Yang diterima", uang(jumlah - pph)]]} confirmDisabled={!f.periodeId ? "Pilih gajiannya" : belum && !f.alasan.trim() ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("setujuHak", { periodeId: f.periodeId, alasan: f.alasan, item: rows.map((r) => ({ ...isiHak(r), nilai: r.nilai, cara: "penuh", ganti: "", bagian: [] })) }); onJadi(`${angka(rows.length)} insentif masuk ke gaji ${d.periode.find((p) => p.id === f.periodeId)?.nama}. Hitung ulang gajiannya.`); }}>
            <PilihGajian d={d} nilai={f.periodeId} onUbah={(periodeId) => setF({ ...f, periodeId })} />
            {belum && <MessageStrip tone="warn" title={`${belum}.`}>Nilainya masih bisa berubah.</MessageStrip>}
            <IsianPanjang label="Alasan" required={belum !== ""} maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />
        </DialogIsian>
    );
}
function FormSelisih({ r, d, jaga, onTutup, onJadi }: Bentuk & { r: BarisHak; d: IsiInsentif }) {
    const penerima = r.bagian.length ? r.bagian.map((b) => [b.karyawanId, b.nama] as const) : r.pemilik ? [[r.pemilik.id, r.pemilik.nama] as const] : [], orang = penerima.filter(([id]) => id !== d.hak.karyawan), dibagi = penerima.length > 1, penuh = Math.abs(r.bedaBersih), semula = { putusan: "", periodeId: "", karyawanId: orang.length === 1 ? orang[0][0] : "", nilai: "", alasan: "" };
    const [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), naik = r.beda > 0, nilai = dibagi ? angkaUang(f.nilai) : penuh, lewat = f.putusan === "ikut" && nilai !== null && nilai > penuh;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Selisih insentif ${namaHak(r)}`} description="Hitungannya berubah sesudah dibayar, misalnya karena retur. Tidak ada yang dipotong sebelum diputuskan di sini." confirmLabel="Simpan keputusan" facts={[["Hitungan sekarang", uang(r.nilai)], ["Yang sudah dicatat", uang(r.nilai - r.beda)], ["Selisih", naikTurun(r.beda)], ["Sesudah PPh", naikTurun(r.bedaBersih)]]}
            confirmDisabled={!orang.length ? "Hubungkan dulu kodenya ke karyawan" : !f.putusan ? "Pilih keputusannya" : !f.karyawanId ? "Pilih orangnya" : f.putusan === "ikut" && !nilai ? "Isi nilainya" : lewat ? `Paling banyak ${uang(penuh)}` : !f.periodeId ? "Pilih gajiannya" : !f.alasan.trim() ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("selisih", { ...isiHak(r), id, periodeId: f.periodeId, karyawanId: f.karyawanId, nilai: f.putusan === "ikut" ? (naik ? nilai : -nilai!) : 0, beda: r.beda, alasan: f.alasan }); onJadi(f.putusan === "ikut" ? "Selisihnya masuk sebagai koreksi gaji. Hitung ulang gajiannya." : "Selisihnya dicatat tanpa mengubah gaji."); }}>
            <Pilih label="Keputusan" isi={[["ikut", `${naik ? "Tambahkan" : "Kurangi"} ${uang(penuh)} di gaji`], ["biar", "Biarkan, gajinya tidak diubah"]]} nilai={f.putusan} onUbah={(putusan) => ada({ putusan })} />
            <Isian>{dibagi && <Pilih label="Untuk siapa" isi={orang} nilai={f.karyawanId} onUbah={(karyawanId) => ada({ karyawanId })} />}{dibagi && f.putusan === "ikut" && <Uang label="Bagian orang ini" nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} />}<PilihGajian d={d} nilai={f.periodeId} onUbah={(periodeId) => ada({ periodeId })} /></Isian>
            {dibagi && f.putusan === "ikut" && <Catatan>Insentif ini dibagi ke {angka(penerima.length)} orang, dan keputusannya dicatat sekali untuk satu orang. Bagian penerima lain ditambahkan lewat Koreksi di gajinya.</Catatan>}
            <IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
function FormTautkan({ r, d, jaga, onTutup, onJadi }: Bentuk & { r: BarisHak; d: IsiInsentif }) {
    const [k, setK] = useState(""), orang = d.orang.find((o) => o.id === k)?.nama;
    return <DialogIsian jaga={jaga} terisi={k !== ""} open onClose={onTutup} title={`Siapa ${r.kode}?`} description={r.pemilik ? `Sekarang milik ${r.pemilik.nama}. Yang sudah masuk gaji tidak ikut berpindah.` : "Cukup dihubungkan sekali. Insentif bulan berikutnya langsung mengenali orangnya."} confirmLabel="Hubungkan" confirmDisabled={k ? undefined : "Pilih karyawannya"} onConfirm={async () => { await tindak("tautkan", { kode: r.kode, karyawanId: k, pindah: r.pemilik !== null }); onJadi(`${r.kode} dihubungkan ke ${orang}.`); }}><PilihOrang label="Karyawan" orang={d.orang.map((o) => ({ id: o.id, nama: `${o.nama}, ${o.nomor}` }))} kecuali={r.pemilik?.id} nilai={k} onUbah={setK} /></DialogIsian>;
}
