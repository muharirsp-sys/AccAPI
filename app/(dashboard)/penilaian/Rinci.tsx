/*
 * Tujuan: Satu penilaian (owner Q388, Q392-Q394): angka tiap ukuran, pembetulan beserta buktinya, hasil dan hambatan, dukungan perusahaan, pengiriman ke karyawan, jawaban keberatan, dan penyelesaiannya. Tidak ada promosi, sanksi, atau gaji yang mengikuti nilainya.
 * Caller: ./Penilaian, ../saya/Kinerja (penilaian tim). Dependensi: GET ?bagian=rinci, POST simpan|hitung|langkah|jawabKeberatan /api/penilaian. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { alurNilai, mulaiTunggu, namaMasa, otomatis, type LangkahNilai } from "@/lib/kinerja/aturan";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";
import { Alinea, DaftarButir, DaftarKeberatan, LencanaNilai, angka, besar, ketButir, tindak, usePenilaian, type IsiRinci } from "./bersama";

type Butir = IsiRinci["nilai"]["butir"][number];
type Keberatan = IsiRinci["keberatan"][number];
export default function Rinci({ id, tim = false, kabar, jaga, onKembali }: { id: string; tim?: boolean; kabar: (t: string) => void; jaga: Jaga; onKembali: () => void }) {
    const [load, ulang] = usePenilaian<IsiRinci>({ bagian: "rinci", id, ...(tim ? { tim: "1" } : {}) }), d = load.data, kembali = <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar penilaian</Button></span>;
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Penilaian" />
            {d && <Isi key={d.nilai.dilihat} d={d} jaga={jaga} onJadi={(t) => { kabar(t); ulang(); }} />}
        </div>
    );
}
type IsiButir = { nyata: string; catatan: string; keluar: string; betul: boolean; luar: boolean };
const mula = (b: Butir): IsiButir => ({ nyata: b.nyata === null ? "" : keIsian(b.nyata), catatan: b.catatan, keluar: b.keluar, betul: !otomatis(b.sumber) || b.nyata !== b.asli, luar: b.keluar !== "" });
const angkaButir = (b: Butir, x: IsiButir) => (x.betul ? (x.nyata.trim() ? angkaIsian(x.nyata) : null) : b.asli);
/** Kalimat = yang masih kurang di ukuran itu; sama dengan yang diperiksa server. */
function kurangButir(b: Butir, x: IsiButir): string {
    const n = angkaButir(b, x);
    if (x.betul && x.nyata.trim() && (n === null || n < 0)) return `Angka ${b.nama} belum benar`;
    if (x.luar && x.keluar.trim().length < 10) return `Jelaskan sebab ${b.nama} tidak dihitung`;
    return n !== null && n !== b.asli && !x.catatan.trim() ? `Tulis bukti angka ${b.nama}` : "";
}
function Isi({ d, jaga, onJadi }: { d: IsiRinci; jaga: Jaga; onJadi: (t: string) => void }) {
    const n = d.nilai, ubah = d.hak.ubah, bulan = n.jenis === "bulan";
    const [semula] = useState(() => ({ butir: Object.fromEntries(n.butir.map((b) => [b.id, mula(b)])), hasil: n.hasil, hambatan: n.hambatan, dukungan: n.dukungan })), [f, setF] = useState(semula), [di, setDi] = useState<LangkahNilai | Keberatan | null>(null), [sibuk, setSibuk] = useState(false), [gagal, setGagal] = useState("");
    const terisi = JSON.stringify(f) !== JSON.stringify(semula), kurang = n.butir.map((b) => kurangButir(b, f.butir[b.id])).find(Boolean) ?? "", satuan = (id: string) => n.butir.find((b) => b.id === id)?.satuan ?? "", tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); onJadi(t); } };
    useIsian(jaga, terisi);
    const isiButir = (id: string, x: Partial<IsiButir>) => setF({ ...f, butir: { ...f.butir, [id]: { ...f.butir[id], ...x } } }), belumDijawab = d.keberatan.filter((k) => k.jawab === null).length;
    const alur = (l: LangkahNilai) => alurNilai({ status: n.status, nilai: n.nilai, hasil: n.hasil, dikirim: mulaiTunggu(n.dikirimPada && hariIniWita(new Date(n.dikirimPada)), d.keberatan.map((k) => k.jawabPada && hariIniWita(new Date(k.jawabPada)))), ditanggapi: n.ditanggapiPada !== null, keberatan: belumDijawab }, l, d.hak, d.hariIni, "x"), pihak = !d.hak.sendiri && (d.hak.penilai || d.hak.hrd);
    const jalan = async (f: () => Promise<void>) => { setSibuk(true); setGagal(""); try { await f(); } catch (e) { setGagal(pesan(e)); } finally { setSibuk(false); } };
    const simpan = async () => { await tindak("simpan", { id: n.id, dilihat: n.dilihat, hasil: f.hasil, hambatan: f.hambatan, dukungan: f.dukungan, butir: n.butir.map((b) => { const x = f.butir[b.id]; return { id: b.id, nyata: angkaButir(b, x), catatan: x.catatan, keluar: x.luar ? x.keluar : "" }; }) }); onJadi("Penilaiannya tersimpan."); };
    const hitung = async () => { await tindak("hitung", { id: n.id, dilihat: n.dilihat }); onJadi("Angkanya sudah diambil lagi. Yang sudah Anda betulkan tidak berubah."); };
    return (
        <>
            <Section title={d.karyawan.nama} subtitle={[n.jabatan, `Penilaian ${n.namaMasa}`].filter(Boolean).join(", ")} actions={<LencanaNilai status={n.status} ditanggapi={Boolean(n.ditanggapiPada)} />}>
                <div className="fi-sect-in" style={{ gap: 12 }}>
                    <KeyValues items={[["Nilai", <b key="n">{angka(n.nilai)}{n.nilai !== null && " dari 100"}</b>], ...(n.terhitung < 100 ? [["Bobot yang terhitung", `${n.terhitung} dari 100`] as [string, string]] : []), ["Penilai", n.penilai || "Belum ada, diurus HRD"], ...(n.dikirimPada ? [["Dikirim", `${tanggalWita(n.dikirimPada)}, ${n.dikirimNama}`] as [string, string]] : []), ...(n.selesaiPada ? [["Selesai", `${tanggalWita(n.selesaiPada)}, ${n.selesaiNama}`] as [string, string]] : [])]} />
                    {n.status === "batal" && n.alasan && <Catatan>Dibatalkan: {n.alasan}</Catatan>}
                    {d.fakta.length > 0 && <div><b>Bahan pembicaraan</b><ul className="fi-titik">{d.fakta.map((x) => <li key={x}>{x}</li>)}</ul></div>}
                </div>
            </Section>
            {bulan ? <Section title="Ukuran">{ubah ? <ul style={POLOS}>{n.butir.map((b) => <UbahButir key={b.id} b={b} x={f.butir[b.id]} onUbah={(x) => isiButir(b.id, x)} />)}</ul> : <DaftarButir butir={n.butir} />}</Section>
                : <Section title="Penilaian bulanan" subtitle="Nilai di atas adalah rata-ratanya"><ul style={POLOS}>{n.bulanan.map((b) => <Baris key={b.masa} judul={namaMasa(b.masa)} ket={b.terhitung < 100 ? `${b.terhitung} dari 100 bobot terhitung` : undefined} lencana={<b className="fi-tnum">{angka(b.nilai)}</b>} />)}</ul></Section>}
            <Section title="Hasil, hambatan, dan dukungan">
                <div className="fi-sect-in" style={{ gap: 14 }}>
                    {ubah ? <>
                        <IsianPanjang label="Ringkasan hasil" required baris={3} maks={2000} help="Apa yang tercapai dan apa yang perlu diperbaiki, dengan contohnya." nilai={f.hasil} onUbah={(hasil) => setF({ ...f, hasil })} />
                        <IsianPanjang label="Hambatan" baris={3} maks={2000} help="Termasuk yang berasal dari bagian lain, sistem, atau pemasok." nilai={f.hambatan} onUbah={(hambatan) => setF({ ...f, hambatan })} />
                        <IsianPanjang label="Dukungan yang akan diberikan" baris={3} maks={2000} help="Apa yang disediakan perusahaan, oleh siapa, dan kapan." nilai={f.dukungan} onUbah={(dukungan) => setF({ ...f, dukungan })} />
                    </> : <><Alinea judul="Hasil" isi={n.hasil || "Belum diisi"} /><Alinea judul="Hambatan" isi={n.hambatan} /><Alinea judul="Dukungan perusahaan" isi={n.dukungan} /></>}
                </div>
            </Section>
            {(n.tanggapan || n.ditanggapiPada) && <Section title="Tanggapan karyawan" subtitle={n.ditanggapiPada ? `${waktuWita(n.ditanggapiPada)} WITA` : undefined}><div className="fi-sect-in"><p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{n.tanggapan || "Sudah dibaca, tanpa catatan."}</p></div></Section>}
            <DaftarKeberatan rows={d.keberatan} satuan={satuan} aksi={(k) => pihak && n.status === "dikirim" && <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Jawab keberatan ${k.nama}`} onClick={() => setDi(k)}>Jawab keberatan</Button></span>} />
            {d.riwayat.length > 0 && <Section title="Penilaian sebelumnya"><ul style={POLOS}>{d.riwayat.map((r) => <Baris key={r.masa} judul={namaMasa(r.masa)} ket={r.jabatan} lencana={<b className="fi-tnum">{angka(r.nilai)}</b>} />)}</ul></Section>}
            {gagal && <MessageStrip tone="neg" title="Belum tersimpan.">{gagal}</MessageStrip>}
            {pihak && (n.status === "draf" || n.status === "dikirim") && <div className="grid gap-2">
                <span className="fi-btnrow">
                    {ubah && <Button variant={terisi ? "primary" : "secondary"} busy={sibuk} disabled={!terisi || kurang !== "" || sibuk} disabledReason={!terisi ? "Belum ada yang diubah" : kurang || undefined} onClick={() => void jalan(simpan)}>Simpan</Button>}
                    {n.status === "draf" && <Button variant={terisi ? "secondary" : "primary"} disabled={terisi || alur("kirim") !== null || sibuk} disabledReason={terisi ? "Simpan dulu perubahannya" : alur("kirim") ?? undefined} onClick={() => setDi("kirim")}>Kirim ke karyawan</Button>}
                    {n.status === "dikirim" && <Button variant="primary" disabled={alur("selesai") !== null} disabledReason={alur("selesai") ?? undefined} onClick={() => setDi("selesai")}>Selesaikan</Button>}
                    {ubah && <Button disabled={terisi || sibuk} disabledReason={terisi ? "Simpan dulu perubahannya" : undefined} onClick={() => void jalan(hitung)}>Ambil angka terbaru</Button>}
                    {d.hak.hrd && <Button variant="tertiary" disabled={terisi} disabledReason={terisi ? "Simpan dulu perubahannya" : undefined} onClick={() => setDi("batal")}>Batalkan penilaian</Button>}
                </span>
                {(terisi ? kurang : n.status === "draf" ? alur("kirim") : alur("selesai")) && <Catatan>{terisi ? kurang : n.status === "draf" ? alur("kirim") : alur("selesai")}</Catatan>}
            </div>}
            {typeof di === "string" && <FormLangkah langkah={di} d={d} {...form} />}
            {di && typeof di === "object" && <FormJawab k={di} b={n.butir.find((b) => b.id === di.butir)!} {...form} />}
        </>
    );
}
function UbahButir({ b, x, onUbah }: { b: Butir; x: IsiButir; onUbah: (x: Partial<IsiButir>) => void }) {
    const auto = otomatis(b.sumber), n = angkaButir(b, x), salah = x.nyata.trim() !== "" && (n === null || n < 0);
    return (
        <Baris judul={b.nama} ket={ketButir(b)} lencana={<b className="fi-tnum">{x.luar ? "Tidak dihitung" : besar(salah ? null : n, b.satuan)}</b>}>
            {auto && <label className="fi-check"><input type="checkbox" checked={x.betul} onChange={(e) => onUbah(e.target.checked ? { betul: true, nyata: b.asli === null ? "" : keIsian(b.asli) } : { betul: false, nyata: b.asli === null ? "" : keIsian(b.asli), catatan: "" })} /> {b.asli === null ? `Isi angka ${b.nama} sendiri` : `Betulkan angka ${b.nama}`}</label>}
            {x.betul && <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                <FormField label={`Angka ${b.nama}`} help={b.satuan ? `Dalam ${b.satuan === "%" ? "persen" : b.satuan}` : undefined} error={salah ? "Isi dengan angka, misalnya 92,5." : undefined}>{(a) => <input {...a} type="text" inputMode="decimal" autoComplete="off" className="fi-input fi-tnum" maxLength={20} value={x.nyata} onChange={(e) => onUbah({ nyata: e.target.value })} />}</FormField>
                <IsianPanjang label={`Bukti angka ${b.nama}`} required={n !== null && n !== b.asli} baris={1} help="Dari catatan atau laporan apa." nilai={x.catatan} onUbah={(catatan) => onUbah({ catatan })} />
            </div>}
            <label className="fi-check"><input type="checkbox" checked={x.luar} onChange={(e) => onUbah({ luar: e.target.checked, keluar: "" })} /> Tidak dihitung karena sebab di luar kendalinya</label>
            {x.luar && <IsianPanjang label={`Sebab ${b.nama} tidak dihitung`} required maks={300} help="Minimal 10 huruf. Karyawan ikut membacanya." nilai={x.keluar} onUbah={(keluar) => onUbah({ keluar })} />}
        </Baris>
    );
}
function FormLangkah({ langkah, d, jaga, onTutup, onJadi }: Bentuk & { langkah: LangkahNilai; d: IsiRinci }) {
    const [alasan, setAlasan] = useState(""), n = d.nilai, batal = langkah === "batal";
    const kata = { kirim: { judul: `Kirim penilaian ini ke ${d.karyawan.nama}?`, ket: "Karyawan membacanya di Halaman Saya, bisa menanggapi, dan bisa menyatakan keberatan. Sesudah dikirim angkanya hanya berubah lewat jawaban keberatan.", tombol: "Kirim", jadi: `Penilaian ${d.karyawan.nama} sudah dikirim.` }, selesai: { judul: "Selesaikan penilaian ini?", ket: "Sesudah selesai, isinya tidak bisa diubah lagi. Keputusan apa pun tentang karyawan tetap diambil orang, bukan dari nilainya sendiri.", tombol: "Selesaikan", jadi: `Penilaian ${d.karyawan.nama} selesai.` }, batal: { judul: "Batalkan penilaian ini?", ket: "Penilaian baru untuk masa yang sama bisa dibuat lagi. Yang dibatalkan tetap tersimpan.", tombol: "Batalkan penilaian", jadi: `Penilaian ${d.karyawan.nama} dibatalkan.` } }[langkah];
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={kata.judul} description={kata.ket} facts={batal ? undefined : [["Masa", n.namaMasa], ["Nilai", `${angka(n.nilai)} dari 100`]]} confirmLabel={kata.tombol} cancelLabel="Kembali" tone={batal ? "negative" : "primary"} confirmDisabled={batal && !alasan.trim() ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("langkah", { id: n.id, langkah, dilihat: n.dilihat, alasan }); onJadi(kata.jadi); }}>{batal && <IsianPanjang label="Alasan" required maks={300} nilai={alasan} onUbah={setAlasan} />}</DialogIsian>
    );
}
function FormJawab({ k, b, jaga, onTutup, onJadi }: Bentuk & { k: Keberatan; b: Butir }) {
    const [f, setF] = useState({ cara: "tetap", nyata: b.nyata === null ? "" : keIsian(b.nyata), keluar: "", jawab: "" }), nyata = angkaIsian(f.nyata), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const pilihan = b.keluar ? [["tetap", "Tetap tidak dihitung"], ["betul", "Dihitung lagi"]] as const : [["tetap", `Angkanya tetap ${besar(b.nyata, b.satuan)}`], ["betul", "Angkanya dibetulkan"], ["luar", "Tidak dihitung karena sebab di luar kendalinya"]] as const;
    return (
        <DialogIsian jaga={jaga} terisi={f.jawab !== "" || f.cara !== "tetap"} open onClose={onTutup} title={`Jawab keberatan ${k.nama}`} description={k.isi} confirmLabel="Kirim jawaban"
            confirmDisabled={f.cara === "betul" && (nyata === null || nyata < 0) ? "Isi angka yang benar" : f.cara === "luar" && f.keluar.trim().length < 10 ? "Jelaskan sebabnya, minimal 10 huruf" : !f.jawab.trim() ? "Tulis jawabannya" : undefined}
            onConfirm={async () => { await tindak("jawabKeberatan", { id: k.id, jawab: f.jawab, ...(f.cara === "betul" ? { nyata } : f.cara === "luar" ? { keluar: f.keluar } : {}) }); onJadi(f.cara === "tetap" ? "Keberatannya sudah dijawab." : "Keberatannya sudah dijawab dan nilainya dihitung lagi."); }}>
            <fieldset className="fi-field" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Keputusan</legend>{pilihan.map(([v, nama]) => <label key={v} className="fi-check"><input type="radio" name="keputusan" checked={f.cara === v} onChange={() => ada({ cara: v })} /> {nama}</label>)}</fieldset>
            {f.cara === "betul" && <FormField label="Angka yang benar" required help={b.satuan ? `Dalam ${b.satuan === "%" ? "persen" : b.satuan}` : undefined} error={f.nyata.trim() && nyata === null ? "Isi dengan angka, misalnya 92,5." : undefined}>{(a) => <input {...a} type="text" inputMode="decimal" autoComplete="off" className="fi-input fi-tnum" maxLength={20} value={f.nyata} onChange={(e) => ada({ nyata: e.target.value })} />}</FormField>}
            {f.cara === "luar" && <IsianPanjang label="Sebabnya" required maks={300} help="Minimal 10 huruf." nilai={f.keluar} onUbah={(keluar) => ada({ keluar })} />}
            <IsianPanjang label="Jawaban untuk karyawan" required baris={3} maks={1000} nilai={f.jawab} onUbah={(jawab) => ada({ jawab })} />
        </DialogIsian>
    );
}
