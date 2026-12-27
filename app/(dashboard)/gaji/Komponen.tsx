/*
 * Tujuan: Komponen gaji, cara hitungnya, dan nilainya (owner Q373). Yang diubah selalu menjadi usulan bertanggal dan baru dipakai menghitung sesudah disahkan.
 * Caller: ./Gaji. Dependensi: GET ?bagian=komponen, POST komponen|aturan|nilai|putus /api/gaji, ./Unggah, lib/gaji/aturan salahAturan. Main Functions: Komponen (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { CARA, GOLONGAN, HARI_HITUNG, LINGKUP, pinjamanJalan, salahAturan, type Aturan, type Cara, type Golongan, type HariHitung, type Lingkup } from "@/lib/gaji/aturan";
import type { isiKomponen } from "@/lib/gaji/lihat";
import { tanggalWita } from "@/lib/tampil";
import FormUnggah from "./Unggah";
import { Centang, Uang, angkaUang, beda, kalimatAturan, nilaiTeks, tindak, useGaji, type Bentuk, type Dasar, type Umum } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiKomponen>> & Umum;
type Satu = Isi["komponen"][number];
type Nilai = Isi["nilai"][number];
type Hasil = "sah" | "tolak" | "batal";
type Putus = { jenis: "aturan" | "nilai"; hasil: Hasil; ids: string[]; sendiri: boolean; judul: string };
type Dialog = { jenis: "komponen"; k?: Satu } | { jenis: "aturan"; k: Satu } | { jenis: "nilai"; k: Satu; lama?: Nilai; henti?: boolean } | { jenis: "unggah" } | { jenis: "putus"; p: Putus };
/** Cara hitung yang dipakai mengisi nilainya: usulan lebih dulu, supaya komponen baru bisa disusun sekaligus. */
const caraKini = (k: Satu): Cara | undefined => { const a = k.usul ?? k.sedang ?? k.nanti[0]; return a && !a.aturan.berhenti ? a.cara : undefined; };
const bernilai = (k: Satu) => { const c = caraKini(k); return c !== undefined && c !== "isian" && c !== "insentif"; };
const masa = (n: Nilai) => `Mulai ${tanggalWita(n.mulai)}${n.selesai ? ` sampai ${tanggalWita(n.selesai)}` : ""}`;
const KATA: Record<Hasil, string> = { sah: "Sahkan", tolak: "Tolak", batal: "Tarik usulan" };
export default function Komponen({ kabar, jaga }: Dasar) {
    const [load, ulang] = useGaji<Isi>({ bagian: "komponen" }), d = load.data, [di, setDi] = useState<Dialog | null>(null), [buka, setBuka] = useState("");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Komponen gaji" />;
    const { hak } = d, tutup = () => setDi(null), jadi = (x: string) => { tutup(); kabar(x); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi }, nama = (id: string) => d.komponen.find((k) => k.id === id)?.nama ?? d.jabatan.find((j) => j.id === id)?.nama ?? "yang sudah dihapus", kini = d.komponen.find((k) => k.id === buka);
    const usulAturan = d.komponen.filter((k) => k.usul), usulNilai = d.nilai.filter((n) => n.status === "usul"), putus = (p: Omit<Putus, "sendiri">, oleh: readonly string[]) => setDi({ jenis: "putus", p: { ...p, sendiri: oleh.includes(hak.id) } });
    const tambah = hak.kelola ? <Button variant="primary" onClick={() => setDi({ jenis: "komponen" })}>Tambah komponen</Button> : undefined, tombolUsul = (k: Satu) => <span className="fi-btnrow fi-btnrow--teks">{hak.sahkan && <Button aria-label={`Sahkan cara hitung ${k.nama}`} onClick={() => putus({ jenis: "aturan", hasil: "sah", ids: [k.usul!.id], judul: `cara hitung ${k.nama}` }, [k.usul!.olehId])}>Sahkan</Button>}{hak.sahkan && <Button variant="tertiary" aria-label={`Tolak cara hitung ${k.nama}`} onClick={() => putus({ jenis: "aturan", hasil: "tolak", ids: [k.usul!.id], judul: `cara hitung ${k.nama}` }, [])}>Tolak</Button>}{hak.kelola && <Button variant="tertiary" aria-label={`Tarik usulan cara hitung ${k.nama}`} onClick={() => putus({ jenis: "aturan", hasil: "batal", ids: [k.usul!.id], judul: `cara hitung ${k.nama}` }, [])}>Tarik usulan</Button>}</span>;
    const dialog = <>
        {di?.jenis === "komponen" && <FormKomponen {...form} k={di.k} urut={Math.max(0, ...d.komponen.map((k) => k.urut)) + 10} />}
        {di?.jenis === "aturan" && <FormAturan {...form} k={di.k} d={d} nama={nama} />}
        {di?.jenis === "nilai" && <FormNilai {...form} k={di.k} lama={di.lama} henti={di.henti} d={d} />}
        {di?.jenis === "unggah" && <FormUnggah guna="nilai" {...form} />}
        {di?.jenis === "putus" && <FormPutus {...form} p={di.p} />}
    </>;
    if (kini) return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => setBuka("")}>Kembali ke daftar komponen</Button></span>
            <Tunggu load={load} ulang={ulang} label="Nilai komponen" />
            <TabelNilai key={kini.id} judul={`Nilai ${kini.nama}`} rows={d.nilai.filter((n) => n.komponenId === kini.id)} d={d} putus={putus} tambah={hak.kelola ? <Button variant="primary" onClick={() => setDi({ jenis: "nilai", k: kini })}>Tambah nilai</Button> : undefined} onUbah={hak.kelola ? (n, henti) => setDi({ jenis: "nilai", k: kini, lama: n, henti }) : undefined} />
            {dialog}
        </div>
    );
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Komponen gaji" />
            {usulAturan.length > 0 && <Section title="Cara hitung yang menunggu disahkan" subtitle="Belum dipakai menghitung"><ul style={POLOS}>{usulAturan.map((k) => <Baris key={k.id} judul={k.nama} ket={`${kalimatAturan(k.usul!.cara, k.usul!.aturan, nama)}. Mulai ${tanggalWita(k.usul!.mulai)}, diusulkan ${k.usul!.olehNama}: ${k.usul!.alasan}`}>{tombolUsul(k)}</Baris>)}</ul></Section>}
            {usulNilai.length > 0 && <TabelNilai judul="Nilai yang menunggu disahkan" rows={usulNilai} d={d} putus={putus} semua />}
            {!d.komponen.length ? <Section title="Komponen gaji"><EmptyState title="Belum ada komponen" message="Isi sesuai yang dipakai perusahaan sekarang, misalnya gaji pokok, tunjangan, lembur, potongan, dan angsuran. Tidak ada tarif bawaan." action={tambah} /></Section>
                : (Object.keys(GOLONGAN) as Golongan[]).map((g) => { const rows = d.komponen.filter((k) => k.golongan === g); return rows.length > 0 && (
                    <Section key={g} title={GOLONGAN[g]}>
                        <ul style={POLOS}>{rows.map((k) => { const n = d.nilai.filter((x) => x.komponenId === k.id && x.status === "sah").length, mati = k.sedang?.aturan.berhenti === true; return (
                            <Baris key={k.id} judul={k.nama} ket={k.sedang ? kalimatAturan(k.sedang.cara, k.sedang.aturan, nama) : k.usul ? "Cara hitungnya menunggu disahkan" : k.nanti.length ? "Belum berlaku" : "Cara hitungnya belum ditentukan"} lencana={mati ? <StatusBadge tone="neu">Tidak dipakai</StatusBadge> : !k.sedang && !k.nanti.length ? <StatusBadge tone="warn">Belum dipakai menghitung</StatusBadge> : !n && bernilai(k) && !(caraKini(k) === "lembur" && k.sedang?.aturan.dari?.length) ? <StatusBadge tone="warn">Belum ada nilainya</StatusBadge> : undefined}>
                                {k.nanti.map((a) => <Catatan key={a.id}>Mulai {tanggalWita(a.mulai)}: {kalimatAturan(a.cara, a.aturan, nama)}</Catatan>)}
                                <span className="fi-btnrow fi-btnrow--teks">{(bernilai(k) || n > 0) && <Button aria-label={`Nilai ${k.nama}`} onClick={() => { setBuka(k.id); window.scrollTo({ top: 0 }); }}>Lihat nilainya{n ? ` (${angka(n)})` : ""}</Button>}{hak.kelola && !k.usul && <Button variant="tertiary" aria-label={`Ubah cara hitung ${k.nama}`} onClick={() => setDi({ jenis: "aturan", k })}>{k.sedang || k.nanti.length ? "Ubah cara hitung" : "Tentukan cara hitung"}</Button>}{hak.kelola && <Button variant="tertiary" aria-label={`Ubah nama ${k.nama}`} onClick={() => setDi({ jenis: "komponen", k })}>Ubah nama</Button>}</span>
                            </Baris>); })}</ul>
                    </Section>); })}
            {hak.kelola && d.komponen.length > 0 && <span className="fi-btnrow">{tambah}{d.komponen.some(bernilai) && <Button onClick={() => setDi({ jenis: "unggah" })}>Unggah nilai dari Excel</Button>}</span>}
            {dialog}
        </div>
    );
}
/** Daftar nilai satu komponen, atau semua usulan. Usulan bisa diputuskan sekaligus. */
function TabelNilai({ judul, rows: semuaRows, d, putus, semua, tambah, onUbah }: { judul: string; rows: Nilai[]; d: Isi; putus: (p: Omit<Putus, "sendiri">, oleh: readonly string[]) => void; semua?: boolean; tambah?: React.ReactNode; onUbah?: (n: Nilai, henti: boolean) => void }) {
    const [cari, setCari] = useState(""), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), q = cari.trim().toUpperCase(), komponen = (n: Nilai) => d.komponen.find((k) => k.id === n.komponenId)!, rows = semuaRows.filter((n) => !q || [n.untuk, komponen(n).nama].some((x) => x.toUpperCase().includes(q))), { tampil, lagi } = useSebagian(rows, q);
    const usul = semuaRows.filter((n) => n.status === "usul"), pilihan = rows.filter((n) => n.status === "usul" && pilih.has(n.id)), putusan = pilihan.filter((n) => !n.sendiri), bisa = d.hak.sahkan || d.hak.kelola, minta = (hasil: Hasil) => { const x = hasil === "batal" ? pilihan : putusan; putus({ jenis: "nilai", hasil, ids: x.map((n) => n.id), judul: x.length === 1 ? `${komponen(x[0]).nama} untuk ${x[0].untuk}` : `${angka(x.length)} nilai` }, x.map((n) => n.olehId)); setPilih(new Set()); };
    /** Yang menyangkut dirinya sendiri hanya bisa ditarik, tidak bisa diputuskan. */
    const bolehPilih = (n: Nilai) => n.status === "usul" && (d.hak.kelola || !n.sendiri), usulBisa = rows.filter(bolehPilih);
    const isi = (n: Nilai) => nilaiTeks(n, caraKini(komponen(n)) ?? komponen(n).sedang?.cara), lencana = (n: Nilai) => (n.status === "usul" ? <StatusBadge tone="warn">{n.sendiri && d.hak.sahkan ? "Menunggu disahkan orang lain" : "Menunggu disahkan"}</StatusBadge> : n.mulai > d.hariIni ? <StatusBadge tone="info">Belum berlaku</StatusBadge> : <StatusBadge tone="pos">Berlaku</StatusBadge>), untuk = (n: Nilai) => (semua ? `${komponen(n).nama}, ${n.untuk}` : n.untuk), ket = (n: Nilai) => `${masa(n)}. ${n.alasan}. ${n.olehNama}`;
    const tombol = (n: Nilai) => onUbah && n.status === "sah" && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ubah nilai ${n.untuk}`} onClick={() => onUbah(n, false)}>Ubah</Button><Button variant="tertiary" aria-label={`Hentikan nilai ${n.untuk}`} onClick={() => onUbah(n, true)}>Hentikan</Button></span>;
    return (
        <>
            {semuaRows.length > 10 && <div style={{ maxWidth: 360 }}><FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder={semua ? "Nama orang atau komponen" : "Nama orang, jabatan, atau bagian"} value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>}
            <ResponsiveTable title={pilihan.length ? `${angka(pilihan.length)} dipilih` : judul} count={rows.length} rows={tampil} rowKey={(n) => n.id} rowLabel={(n) => `Pilih ${untuk(n)}`} {...(bisa && usul.length ? { selected: pilih, onSelectedChange: setPilih, selectableRow: bolehPilih } : {})}
                actions={<>{putusan.length > 0 && d.hak.sahkan && <><Button variant="primary" onClick={() => minta("sah")}>Sahkan ({angka(putusan.length)})</Button><Button onClick={() => minta("tolak")}>Tolak</Button></>}{pilihan.length > 0 && d.hak.kelola && <Button variant="tertiary" onClick={() => minta("batal")}>Tarik usulan</Button>}{!pilihan.length && usulBisa.length > 0 && bisa && <Button onClick={() => setPilih(new Set(usulBisa.map((n) => n.id)))}>Pilih semua usulan</Button>}{!pilihan.length && semuaRows.length > 0 && tambah}</>}
                empty={semuaRows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari." } : { title: "Belum ada nilainya", message: "Isi untuk semua karyawan, satu bagian, satu jabatan, atau satu orang. Nilai yang paling khusus yang dipakai.", action: tambah }}
                columns={[{ key: "untuk", header: "Untuk", cell: (n) => <>{untuk(n)}<div className="fi-small fi-muted">{LINGKUP[n.lingkup]}</div></> }, { key: "nilai", header: "Nilai", align: "end", cell: isi }, { key: "masa", header: "Berlaku", secondary: true, cell: masa }, { key: "alasan", header: "Dasar", secondary: true, cell: (n) => <>{n.alasan}<div className="fi-small fi-muted">{n.olehNama}</div></> }, { key: "status", header: "Keadaan", cell: (n) => <>{lencana(n)}{tombol(n)}</> }]}
                mobileItem={(n) => <><ListItem nama={untuk(n)} amount={isi(n)} title={ket(n)} badge={lencana(n)} />{tombol(n)}</>} />
            {lagi}
        </>
    );
}
function FormPutus({ p, jaga, onTutup, onJadi }: Bentuk & { p: Putus }) {
    const [alasan, setAlasan] = useState(""), wajib = p.hasil === "tolak" || (p.hasil === "sah" && p.sendiri), akibat = { sah: "Mulai tanggal berlakunya, hitungan gaji memakai yang baru. Gaji yang sudah disahkan tidak berubah.", tolak: "Penyusun gaji melihat alasannya dan bisa mengusulkan lagi.", batal: "Usulannya tidak lagi menunggu keputusan." }[p.hasil];
    return <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={`${KATA[p.hasil]}: ${p.judul}?`} description={akibat} confirmLabel={KATA[p.hasil]} cancelLabel="Kembali" tone={p.hasil === "sah" ? "primary" : "negative"} confirmDisabled={wajib && !alasan.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await tindak("putus", { jenis: p.jenis, hasil: p.hasil, ids: p.ids, alasan }); onJadi(`${{ sah: "Sudah disahkan", tolak: "Sudah ditolak", batal: "Usulannya sudah ditarik" }[p.hasil]}: ${p.judul}.`); }}><IsianPanjang label="Alasan" required={wajib} help={p.hasil === "sah" && p.sendiri ? "Wajib diisi karena Anda sendiri yang mengusulkannya." : undefined} maks={300} nilai={alasan} onUbah={setAlasan} /></DialogIsian>;
}
function FormKomponen({ k, urut, jaga, onTutup, onJadi }: Bentuk & { k?: Satu; urut: number }) {
    const semula = { nama: k?.nama ?? "", golongan: (k?.golongan ?? "") as string, urut: String(k?.urut ?? urut) }, [f, setF] = useState(semula), [id] = useState(() => k?.id ?? uuid()), posisi = angkaIsian(f.urut);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={k ? `Ubah ${k.nama}` : "Tambah komponen"} description={k ? "Nama barunya dipakai di hitungan berikutnya. Slip yang sudah disahkan tidak berubah." : "Sesudah ini tentukan cara hitungnya, lalu isi nilainya."} confirmLabel="Simpan"
            confirmDisabled={!f.nama.trim() ? "Isi namanya" : !f.golongan ? "Pilih golongannya" : posisi === null || !Number.isInteger(posisi) || posisi < 0 || posisi > 1000 ? "Urutannya 0 sampai 1.000" : undefined}
            onConfirm={async () => { await tindak("komponen", { id, nama: f.nama, golongan: f.golongan, urut: posisi }); onJadi(k ? "Komponennya tersimpan." : `${f.nama.trim()} ditambahkan. Lanjutkan dengan menentukan cara hitungnya.`); }}>
            <Tulis label="Nama komponen" maks={60} help="Seperti yang tertulis di slip, misalnya Gaji pokok." nilai={f.nama} onUbah={(nama) => setF({ ...f, nama })} />
            {k ? <Catatan>Golongannya {GOLONGAN[k.golongan].toLowerCase()} dan tidak bisa diganti.</Catatan> : <Pilih label="Golongan" isi={daftarIsi(GOLONGAN)} nilai={f.golongan} onUbah={(golongan) => setF({ ...f, golongan })} />}
            <Tulis label="Urutan di slip" mode="numeric" maks={4} help="Angka kecil tampil lebih dulu." nilai={f.urut} onUbah={(x) => setF({ ...f, urut: x })} />
        </DialogIsian>
    );
}
type Tingkat = { sampai: string; kali: string };
function FormAturan({ k, d, nama, jaga, onTutup, onJadi }: Bentuk & { k: Satu; d: Isi; nama: (id: string) => string }) {
    const lama = k.sedang ?? k.nanti[0], a = lama?.aturan;
    const [semula] = useState(() => ({ cara: (lama?.cara ?? "") as string, bagi: a?.bagi ?? true, hari: (a?.hari ?? ["hadir", "telat"]) as string[], dari: a?.dari ?? [], pembagi: a?.pembagi ? keIsian(a.pembagi) : "", kali: (a?.kali ?? []).map((x): Tingkat => ({ sampai: x.sampai === null ? "" : keIsian(x.sampai), kali: keIsian(x.kali) })), batas: a?.batas ? a.batas.toLocaleString("id-ID") : "", wajib: a?.wajib ?? false, jabatan: a?.jabatan ?? [], mulai: "", alasan: "" }));
    const [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), cara = f.cara as Cara, henti = f.cara === "berhenti";
    const lain = new Map(d.komponen.flatMap((x) => { const c = caraKini(x); return x.id !== k.id && c ? [[x.id, c] as const] : []; })), dasar = d.komponen.filter((x) => (cara === "lembur" ? lain.get(x.id) === "tetap" : lain.has(x.id) && lain.get(x.id) !== "persen"));
    const aturan: Aturan = henti ? { berhenti: true } : { ...(f.jabatan.length ? { jabatan: f.jabatan } : {}), ...(cara === "tetap" ? { bagi: f.bagi } : cara === "hari" ? { hari: f.hari as HariHitung[] } : cara === "isian" ? { wajib: f.wajib } : cara === "persen" ? { dari: f.dari, batas: f.batas.trim() ? angkaUang(f.batas) ?? -1 : null } : cara === "lembur" ? { dari: f.dari, pembagi: f.dari.length ? angkaIsian(f.pembagi) : null, kali: f.kali.map((t, i) => ({ sampai: i === f.kali.length - 1 ? null : angkaIsian(t.sampai) ?? 0, kali: angkaIsian(t.kali) ?? 0 })) } : {}) };
    const salah = f.cara ? salahAturan(henti ? lama?.cara ?? "tetap" : cara, aturan, lain) : null, tingkat = (i: number, x: Partial<Tingkat>) => ada({ kali: f.kali.map((t, j) => (j === i ? { ...t, ...x } : t)) });
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={`Cara hitung ${k.nama}`} description="Menjadi usulan dulu, dan dipakai menghitung sesudah disahkan." confirmLabel="Usulkan"
            confirmDisabled={!f.cara ? "Pilih cara hitungnya" : salah ?? (!f.mulai ? "Isi mulai berlakunya" : !f.alasan.trim() ? "Tulis dasarnya" : undefined)}
            onConfirm={async () => { await tindak("aturan", { id, komponenId: k.id, cara: henti ? lama!.cara : cara, aturan, mulai: f.mulai, alasan: f.alasan }); onJadi(`Cara hitung ${k.nama} menunggu disahkan.`); }}>
            <Pilih label="Cara hitung" isi={[...daftarIsi(CARA).filter(([c]) => c !== "insentif" || k.golongan === "hasil"), ...(lama ? [["berhenti", "Tidak dipakai lagi"] as [string, string]] : [])]} nilai={f.cara} onUbah={(x) => ada({ cara: x, dari: [] })} />
            {cara === "tetap" && <label className="fi-check"><input type="checkbox" checked={f.bagi} onChange={(e) => ada({ bagi: e.target.checked })} /> Dihitung sesuai hari kerja bila masuk atau keluar di tengah periode</label>}
            {cara === "hari" && <Centang label="Hari yang dihitung" isi={daftarIsi(HARI_HITUNG)} nilai={f.hari} onUbah={(hari) => ada({ hari })} />}
            {cara === "isian" && <label className="fi-check"><input type="checkbox" checked={f.wajib} onChange={(e) => ada({ wajib: e.target.checked })} /> Tidak boleh kosong; gajinya tertahan sampai diisi</label>}
            {(cara === "persen" || cara === "lembur") && (dasar.length ? <Centang label={cara === "persen" ? "Dihitung dari" : "Upah per jam dihitung dari"} help={cara === "lembur" ? "Kosongkan bila upah per jamnya diisi langsung sebagai nilai." : undefined} isi={dasar.map((x) => [x.id, x.nama] as const)} nilai={f.dari} onUbah={(dari) => ada({ dari })} /> : <Catatan>{cara === "persen" ? "Belum ada komponen lain yang bisa menjadi dasarnya." : "Belum ada komponen tetap, jadi upah per jamnya diisi langsung sebagai nilai."}</Catatan>)}
            {cara === "lembur" && f.dari.length > 0 && <Uang label="Dibagi berapa jam sebulan" satuan="persen" nilai={f.pembagi} onUbah={(pembagi) => ada({ pembagi })} />}
            {cara === "lembur" && <div className="grid gap-3">
                {f.kali.map((t, i) => <div key={i} className="grid gap-3 sm:grid-cols-2">{i < f.kali.length - 1 && <Uang label={`Tingkat ${i + 1}: sampai jam ke`} satuan="persen" nilai={t.sampai} onUbah={(sampai) => tingkat(i, { sampai })} />}<Uang label={f.kali.length === 1 ? "Upah per jam dikali" : i < f.kali.length - 1 ? `Tingkat ${i + 1}: dikali` : "Selebihnya dikali"} satuan="persen" nilai={t.kali} onUbah={(kali) => tingkat(i, { kali })} /></div>)}
                <span className="fi-btnrow fi-btnrow--teks">{f.kali.length < 6 && <Button onClick={() => ada({ kali: [...f.kali, { sampai: "", kali: "" }] })}>{f.kali.length ? "Tambah tingkat" : "Beri pengali jam"}</Button>}{f.kali.length > 0 && <Button variant="tertiary" onClick={() => ada({ kali: f.kali.slice(0, -1) })}>Hapus tingkat terakhir</Button>}</span>
            </div>}
            {cara === "persen" && <Uang label="Dasar paling besar" wajib={false} help="Kosongkan bila tidak ada batasnya." nilai={f.batas} onUbah={(batas) => ada({ batas })} />}
            {f.cara && !henti && cara !== "insentif" && d.jabatan.length > 0 && <Centang label="Lazimnya hanya untuk jabatan" help={cara === "isian" && f.wajib ? "Kosongkan bila semua orang harus diisi." : "Kosongkan bila untuk semua jabatan. Yang di luar jabatan ini ditanyakan saat pemeriksaan."} isi={d.jabatan.map((j) => [j.id, `${j.nama}, ${j.bagian}`] as const)} nilai={f.jabatan} onUbah={(jabatan) => ada({ jabatan })} />}
            {cara === "insentif" && <Catatan>Nilainya tidak diisi di sini. Hak yang dimasukkan dari bagian Insentif tampil di slip beserta PPh-nya.</Catatan>}
            {f.cara && !salah && <Catatan>Hasilnya: {kalimatAturan(cara, aturan, nama)}.</Catatan>}
            <Tanggal label="Mulai berlaku" help="Pilih awal rentang absensi, supaya satu periode memakai satu cara hitung." nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />
            <IsianPanjang label="Alasan atau dasarnya" required maks={300} help="Misalnya surat keputusan atau kebiasaan yang sekarang dipakai." nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
function FormNilai({ k, lama, henti, d, jaga, onTutup, onJadi }: Bentuk & { k: Satu; lama?: Nilai; henti?: boolean; d: Isi }) {
    const cara = caraKini(k) ?? k.sedang?.cara, persen = cara === "persen", [semula] = useState(() => ({ lingkup: (lama?.lingkup ?? "") as Lingkup | "", lingkupId: lama?.lingkupId ?? "", nilai: lama?.nilai == null || henti ? "" : persen ? keIsian(lama.nilai) : lama.nilai.toLocaleString("id-ID"), pokok: lama?.pokok && !henti ? lama.pokok.toLocaleString("id-ID") : "", mulai: "", selesai: "", alasan: "" }));
    const [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), nilai = persen ? angkaIsian(f.nilai) : angkaUang(f.nilai), pokok = f.pokok.trim() ? angkaUang(f.pokok) : null, angsurOrang = cara === "angsuran" && f.lingkup === "orang", angsur = angsurOrang ? d.angsuran.filter((n) => n.komponenId === k.id && n.lingkupId === f.lingkupId) : [], jalan = pinjamanJalan(angsur, f.mulai || d.hariIni), /** Dihentikan sebelum lunas; yang diisi sekarang dihitung dari nol. */ terputus = !henti && !jalan ? angsur.filter((n) => n.pokok !== null && n.terpotong > 0 && n.terpotong < n.pokok).sort((p, q) => q.urut - p.urut)[0] : undefined, menunggu = angsurOrang && d.nilai.some((n) => n.status === "usul" && n.komponenId === k.id && n.lingkup === "orang" && n.lingkupId === f.lingkupId), PER: Partial<Record<Cara, string>> = { hari: "Nilai per hari", telat: "Potongan per menit", lembur: "Upah per jam", persen: "Persen", angsuran: "Angsuran sebulan" };
    const untuk = f.lingkup === "orang" ? d.orang.map((o) => [o.id, `${o.nama}, ${o.nomor}`] as const) : f.lingkup === "jabatan" ? d.jabatan.map((j) => [j.id, `${j.nama}, ${j.bagian}`] as const) : d.bagian.map((b) => [b.id, b.nama] as const);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={henti ? `Hentikan ${k.nama} untuk ${lama!.untuk}` : `${k.nama}${lama ? ` untuk ${lama.untuk}` : ""}`} description={henti ? "Sesudah berhenti, yang dipakai nilai jabatannya, bagiannya, atau nilai semua karyawan bila ada." : "Menjadi usulan dulu. Nilai satu orang mengalahkan nilai jabatannya, lalu bagiannya, lalu nilai semua karyawan."} confirmLabel="Usulkan"
            confirmDisabled={!f.lingkup ? "Pilih untuk siapa" : f.lingkup !== "semua" && !f.lingkupId ? "Pilih untuk siapa" : f.lingkup === "orang" && f.lingkupId === d.hak.karyawan ? "Nilai untuk Anda sendiri diisi orang lain" : menunggu ? "Usulan sebelumnya untuk orang ini belum diputuskan" : !henti && nilai === null ? "Isi nilainya" : persen && (nilai ?? 0) > 100 ? "Persennya paling besar 100" : f.pokok.trim() && !pokok ? "Isi jumlah angsurannya dengan angka" : !henti && jalan && !((pokok ?? 0) > jalan.terpotong) ? (jalan.terpotong ? `Jumlah seluruhnya harus lebih dari ${uang(jalan.terpotong)} yang sudah terpotong` : "Isi jumlah seluruhnya") : !f.mulai ? "Isi mulai berlakunya" : f.selesai && f.selesai < f.mulai ? "Tanggal selesainya sebelum mulai" : !f.alasan.trim() ? "Tulis dasarnya" : undefined}
            onConfirm={async () => { await tindak("nilai", { id, komponenId: k.id, lingkup: f.lingkup, lingkupId: f.lingkup === "semua" ? null : f.lingkupId, nilai: henti ? null : nilai, pokok: angsurOrang && !henti ? pokok : null, mulai: f.mulai, selesai: f.selesai || null, alasan: f.alasan }); onJadi(`${henti ? "Penghentian" : "Nilai"} ${k.nama} menunggu disahkan.`); }}>
            {!lama && <Isian><Pilih label="Untuk" isi={daftarIsi(LINGKUP)} nilai={f.lingkup} onUbah={(x) => ada({ lingkup: x as Lingkup | "", lingkupId: "" })} />{f.lingkup && f.lingkup !== "semua" && <Pilih label={{ orang: "Karyawan", jabatan: "Jabatan", bagian: "Bagian kerja" }[f.lingkup]} isi={untuk} nilai={f.lingkupId} onUbah={(lingkupId) => ada({ lingkupId })} />}</Isian>}
            {!henti && <Isian><Uang label={(cara && PER[cara]) ?? "Nilai sebulan"} satuan={persen ? "persen" : "rupiah"} nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} />{angsurOrang && <Uang label="Jumlah seluruhnya" wajib={jalan !== null} help="Angsurannya berhenti sendiri saat jumlah ini tercapai." nilai={f.pokok} onUbah={(x) => ada({ pokok: x })} />}</Isian>}
            {terputus && <Catatan>{`Pinjaman sebelumnya dihentikan sesudah terpotong ${uang(terputus.terpotong)} dari ${uang(terputus.pokok!)}. Yang diisi di sini dihitung sebagai pinjaman baru, mulai dari nol.`}</Catatan>}
            {jalan && <Catatan>{jalan.terpotong ? `Sudah terpotong ${uang(jalan.terpotong)} dari ${uang(jalan.pokok!)}. ` : `Pinjaman ${uang(jalan.pokok!)} belum terpotong. `}{henti ? "Sisanya tidak dipotong lagi, dan angsuran yang diisi sesudah ini dihitung sebagai pinjaman baru." : "Yang sudah terpotong tetap dihitung. Bila pinjamannya bertambah, naikkan jumlah seluruhnya."}</Catatan>}
            <Isian><Tanggal label={henti ? "Berhenti mulai" : "Mulai berlaku"} nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />{!henti && <Tanggal label="Sampai" wajib={false} help="Kosongkan bila terus berlaku." dari={f.mulai || undefined} nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} />}</Isian>
            <IsianPanjang label="Alasan atau dasarnya" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
