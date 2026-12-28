/*
 * Tujuan: Isian menyusun dan mengubah rancangan aturan (owner Q826, Q828, Q845-Q847): syarat dari data yang ada, tindakan, dasar, penanggung jawab, masa berlaku, dan contoh yang harus kena. SuPer AI boleh mengisikan dari kebijakan tertulis; hasilnya tetap diperiksa orang.
 * Caller: ./{Aturan,Rinci}. Dependensi: GET ?bagian=bentuk, POST simpan / susunAi /api/aturan. Main Functions: AturanBaru, SusunAturan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { BATAS_ATURAN as B, KELOMPOK, KOLOM, OBJEK, OP_ANGKA, OP_TEKS, SUMBER, TINDAKAN, bacaSyarat, baku, kalimat, objekSah, tindakanSah, type Contoh, type JenisKolom, type Objek, type Syarat } from "@/lib/aturan/aturan";
import type { BentukAturan } from "@/lib/aturan/lihat";
import type { Rancangan } from "@/lib/aturan/susun";
import { CariCatatan, tindak, useAturan, type Akun, type Dasar } from "./bersama";
import type { DataRinci } from "./Rinci";

type IsiSyarat = { kunci: string; kolom: string; op: string; angka: string; daftar: string[]; kode: string };
type IsiContoh = { kunci: string; ket: string; kena: string; isi: Record<string, string> };
const SATUAN: Record<JenisKolom, string> = { rp: "Nilai (Rp)", hari: "Banyak hari", jumlah: "Jumlah", persen: "Persen", teks: "" };
const kodeKe = (s: string) => s.split(/[\n,;]+/).map(baku).filter(Boolean);
const syaratBaru = (): IsiSyarat => ({ kunci: uuid(), kolom: "", op: "", angka: "", daftar: [], kode: "" });
const keSyarat = (o: Objek, s: Syarat): IsiSyarat => ({ ...syaratBaru(), kolom: s.kolom, op: s.op, ...(!Array.isArray(s.nilai) ? { angka: keIsian(s.nilai) } : KOLOM[o][s.kolom].pilih ? { daftar: s.nilai } : { kode: s.nilai.join("\n") }) });
const keContoh = (c?: Contoh): IsiContoh => ({ kunci: uuid(), ket: c?.ket ?? "", kena: c ? (c.kena ? "ya" : "tidak") : "", isi: Object.fromEntries(Object.entries(c?.isi ?? {}).filter(([, v]) => v !== null).map(([k, v]) => [k, typeof v === "number" ? keIsian(v) : String(v)])) });
const nilaiSyarat = (o: Objek, s: IsiSyarat) => ({ kolom: s.kolom, op: s.op, nilai: KOLOM[o][s.kolom]?.jenis === "teks" ? (KOLOM[o][s.kolom].pilih ? s.daftar : kodeKe(s.kode)) : angkaIsian(s.angka) });
const tanpaKunci = (f: object) => JSON.stringify(f, (k, v) => (k === "kunci" ? undefined : v));

export function AturanBaru({ jaga, kabar, buka }: Dasar) {
    return <SusunAturan jaga={jaga} onTutup={() => buka({ bagian: "buatan" })} onJadi={(t, id) => { buka({ bagian: "buatan", id }); kabar(t); }} />;
}
type Prop = { d?: DataRinci; jaga: Jaga; onTutup: () => void; onJadi: (teks: string, id: string) => void };
export function SusunAturan(p: Prop) {
    const [load, ulang] = useAturan<Akun & BentukAturan>({ bagian: "bentuk" });
    return load.data ? <Formulir {...p} b={load.data} /> : <Tunggu load={load} ulang={ulang} label="Isian aturan" />;
}
function Formulir({ d, b, jaga, onTutup, onJadi }: Prop & { b: Akun & BentukAturan }) {
    const r = d?.r, lanjutan = r !== undefined && r.ke > 1, [id] = useState(() => r?.id ?? uuid());
    const [semula] = useState(() => ({
        nama: r?.nama ?? "", kelompok: r?.kelompok ?? "", objek: (r?.objek ?? "") as Objek | "", syarat: r ? r.syarat.map((s) => keSyarat(r.objek, s)) : [syaratBaru()], tindakan: r?.tindakan ?? "", pesan: r?.pesan ?? "", sumberJenis: r?.sumberJenis ?? "", sumberKet: r?.sumberKet ?? "",
        pemilikId: b.orang.some((o) => o.id === r?.pemilikId) ? r!.pemilikId : "", penerimaId: b.orang.some((o) => o.id === r?.penerimaId) ? r!.penerimaId! : "", mulai: r?.mulai ?? b.hariIni, sampai: r?.sampai ?? "", contoh: (r?.contoh ?? []).map(keContoh), bolehKecuali: r?.bolehKecuali ?? false, bolehGanti: r?.bolehGanti ?? false, ganti: r?.ganti ?? "", ubahKet: r?.ubahKet ?? "",
    }));
    const [f, setF] = useState(semula), [galat, setGalat] = useState(""), [sibuk, setSibuk] = useState(false), ubah = (x: Partial<typeof f>) => setF((l) => ({ ...l, ...x })), terisi = tanpaKunci(f) !== tanpaKunci(semula);
    useIsian(jaga, terisi);
    const o = f.objek, baca = o ? bacaSyarat(o, f.syarat.map((s) => nilaiSyarat(o, s))) : "Pilih data yang diperiksa.", syarat = typeof baca === "string" ? null : baca, umum = b.umum.filter((u) => u.objek === o && u.kode !== r?.kode), kolomDipakai = o ? [...new Set(f.syarat.map((s) => s.kolom).filter((k) => KOLOM[o][k]))] : [];
    const contohSalah = o ? f.contoh.map((c) => !c.ket.trim() ? "Tulis nama tiap contoh." : !c.kena ? `Pilih hasil yang diharapkan untuk contoh "${c.ket.trim()}".` : kolomDipakai.some((k) => KOLOM[o][k].jenis !== "teks" && c.isi[k]?.trim() && angkaIsian(c.isi[k]) === null) ? `Angka pada contoh "${c.ket.trim()}" belum benar.` : "").find(Boolean) : undefined;
    const kurang = !f.nama.trim() || !f.kelompok ? "Isi nama aturan dan kelompoknya" : typeof baca === "string" ? baca : !f.tindakan || !f.pesan.trim() ? "Pilih tindakan dan tulis yang harus dilakukan" : f.tindakan === "tugas" && !f.penerimaId ? "Pilih penerima tugas" : !f.sumberJenis || !f.sumberKet.trim() ? "Isi dasar aturannya" : !f.pemilikId ? "Pilih penanggung jawab" : !f.mulai || (f.sampai && (f.sampai < f.mulai || f.sampai < b.hariIni)) ? "Periksa tanggalnya" : contohSalah || undefined;
    const simpan = async () => {
        if (!o || !syarat || kurang) return;
        setSibuk(true); setGalat("");
        try {
            const contoh = f.contoh.map((c) => ({ ket: c.ket, kena: c.kena === "ya", isi: Object.fromEntries(kolomDipakai.map((k) => [k, !c.isi[k]?.trim() ? null : KOLOM[o][k].jenis === "teks" ? c.isi[k] : angkaIsian(c.isi[k])])) }));
            await tindak("simpan", { ...f, id, versi: r?.versi, syarat, contoh, sampai: f.sampai || null, ganti: f.ganti || null });
            jaga.isian(false); onJadi("Rancangan disimpan. Coba terhadap data sebelum diajukan.", id);
        } catch (e) { setGalat(pesan(e)); setSibuk(false); }
    };
    const gantiObjek = (v: string) => { if (v === o) return; ubah({ objek: objekSah(v) ? v : "", syarat: [syaratBaru()], contoh: [], ganti: "" }); };
    return (
        <div className="grid gap-4">
            <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => jaga.tanya(onTutup)}>{r ? "Kembali ke aturan" : "Kembali ke daftar"}</Button></div>
            {!r && <DariKebijakan onIsi={(x) => ubah({ objek: x.objek, syarat: x.syarat.map((s) => keSyarat(x.objek, s)), ...(x.objek === o ? {} : { contoh: [], ganti: "" }), tindakan: x.tindakan, pesan: x.pesan || f.pesan, nama: f.nama || x.nama })} />}
            <Section title={r ? `Ubah ${r.nomor} versi ${r.ke}` : "Aturan baru"} subtitle="Aturan hanya memberi keterangan, saran, peringatan, atau tugas. Tidak ada transaksi yang ditahan.">
                <div className="fi-sect-in grid gap-3">
                    <Isian><Tulis label="Nama aturan" nilai={f.nama} onUbah={(nama) => ubah({ nama })} maks={B.nama} /><Pilih label="Kelompok" nilai={f.kelompok} onUbah={(kelompok) => ubah({ kelompok })} isi={daftarIsi(KELOMPOK)} /></Isian>
                    {lanjutan ? <Catatan>Yang diperiksa: {OBJEK[r.objek][0].toLowerCase()}. Versi baru selalu memeriksa data yang sama.</Catatan> : <Pilih label="Data yang diperiksa" nilai={o} onUbah={gantiObjek} isi={Object.entries(OBJEK).map(([k, [n]]) => [k, n] as const)} help="Diganti berarti syarat dan contohnya diisi ulang." />}
                </div>
            </Section>
            {o && <Section title="Syarat" subtitle="Semua syarat harus terpenuhi bersamaan." actions={f.syarat.length < B.syarat ? <Button onClick={() => ubah({ syarat: [...f.syarat, syaratBaru()] })}>Tambah syarat</Button> : undefined}>
                {f.syarat.map((s, i) => <SatuSyarat key={s.kunci} o={o} s={s} ke={i + 1} pilihan={b.pilihan} onUbah={(x) => ubah({ syarat: f.syarat.map((y) => (y.kunci === s.kunci ? { ...y, ...x } : y)) })} onHapus={f.syarat.length > 1 ? () => ubah({ syarat: f.syarat.filter((y) => y.kunci !== s.kunci) }) : undefined} />)}
                <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }} aria-live="polite">{syarat ? <><p style={{ margin: "0 0 4px" }}><b>Dibaca:</b> {OBJEK[o][0].toLowerCase()} dengan</p><ul className="fi-titik" aria-label="Syarat dalam kalimat">{syarat.map((s) => <li key={`${s.kolom}${s.op}`}>{kalimat(o, s)}</li>)}</ul></> : <Catatan>{baca as string}</Catatan>}</div>
            </Section>}
            <Section title="Tindakan dan penanggung jawab"><div className="fi-sect-in grid gap-3">
                <Isian><Pilih label="Tindakan" nilai={f.tindakan} onUbah={(tindakan) => ubah({ tindakan })} isi={Object.entries(TINDAKAN).map(([k, [n]]) => [k, n] as const)} help={tindakanSah(f.tindakan) ? TINDAKAN[f.tindakan][1] : undefined} />{f.tindakan === "tugas" && <PilihOrang label="Penerima tugas" orang={b.orang} nilai={f.penerimaId} onUbah={(penerimaId) => ubah({ penerimaId })} />}</Isian>
                <IsianPanjang label="Yang harus dilakukan" required nilai={f.pesan} onUbah={(x) => ubah({ pesan: x })} maks={B.pesan} help={`Satu kalimat yang dibaca orang saat datanya kena aturan ini.${o === "toko" ? " Untuk toko, nama dan kalimat ini terbaca semua yang membuka Pelanggan 360." : ""}`} />
                <Isian><Pilih label="Dasar aturan" nilai={f.sumberJenis} onUbah={(sumberJenis) => ubah({ sumberJenis })} isi={daftarIsi(SUMBER)} /><Tulis label="Nomor atau nama dasarnya" nilai={f.sumberKet} onUbah={(sumberKet) => ubah({ sumberKet })} maks={B.sumber} help="Misalnya nomor surat atau nama SOP." /></Isian>
                <Isian><PilihOrang label="Penanggung jawab" orang={b.orang} nilai={f.pemilikId} onUbah={(pemilikId) => ubah({ pemilikId })} help="Menjaga aturannya tetap sesuai, dan boleh menghentikannya bila bukan penyusunnya." /></Isian>
                <Isian><Tanggal label="Mulai berlaku" nilai={f.mulai} onUbah={(mulai) => ubah({ mulai })} /><Tanggal label="Selesai" wajib={false} nilai={f.sampai} onUbah={(sampai) => ubah({ sampai })} dari={f.mulai > b.hariIni ? f.mulai : b.hariIni} help="Kosongkan bila tanpa tanggal akhir." /></Isian>
                {lanjutan && <IsianPanjang label="Yang berubah dan alasannya" required nilai={f.ubahKet} onUbah={(ubahKet) => ubah({ ubahKet })} maks={B.ket} />}
                <div className="grid"><label className="fi-check"><input type="checkbox" checked={f.bolehKecuali} onChange={(e) => ubah({ bolehKecuali: e.target.checked })} />Boleh diberi pengecualian</label>{!f.ganti && <label className="fi-check"><input type="checkbox" checked={f.bolehGanti} onChange={(e) => ubah({ bolehGanti: e.target.checked })} />Boleh digantikan aturan yang lebih khusus</label>}</div>
                {(umum.length > 0 || f.ganti) && <Pilih label="Menggantikan aturan umum" wajib={false} nilai={f.ganti} onUbah={(ganti) => ubah({ ganti })} kosong="Tidak menggantikan" isi={umum.map((u) => [u.kode, `${u.nomor}: ${u.nama}`] as const)} help="Data yang kena aturan ini tidak diperiksa lagi oleh aturan umum itu." />}
            </div></Section>
            {o && <Section title="Contoh" subtitle="Paling sedikit satu yang harus kena dan satu yang tidak boleh kena. Contoh ini diperiksa lagi tiap kali aturannya berubah." actions={f.contoh.length < B.contoh ? <Button onClick={() => ubah({ contoh: [...f.contoh, keContoh()] })}>Tambah contoh</Button> : undefined}>
                {f.contoh.map((c, i) => <SatuContoh key={c.kunci} o={o} c={c} ke={i + 1} kolom={kolomDipakai} onUbah={(x) => ubah({ contoh: f.contoh.map((y) => (y.kunci === c.kunci ? { ...y, ...x } : y)) })} onHapus={() => ubah({ contoh: f.contoh.filter((y) => y.kunci !== c.kunci) })} />)}
                {f.contoh.length < B.contoh && <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}><CariCatatan objek={o} label={`Ambil contoh dari ${OBJEK[o][1]} yang ada`} onPilih={(t) => ubah({ contoh: [...f.contoh, { ...keContoh({ ket: `${t.nama} (${t.kunci})`.slice(0, 120), kena: true, isi: t.isi }), kena: "" }] })} /></div>}
            </Section>}
            {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
            <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={!!kurang || !terisi} disabledReason={kurang ?? (terisi ? undefined : "Belum ada yang diubah")} onClick={() => void simpan()}>Simpan rancangan</Button><Button onClick={() => jaga.tanya(onTutup)}>Kembali</Button></div>
        </div>
    );
}
function SatuSyarat({ o, s, ke, pilihan, onUbah, onHapus }: { o: Objek; s: IsiSyarat; ke: number; pilihan: BentukAturan["pilihan"]; onUbah: (x: Partial<IsiSyarat>) => void; onHapus?: () => void }) {
    const k = KOLOM[o][s.kolom], isi = k?.pilih ? [...new Set([...pilihan[k.pilih], ...s.daftar])] : [];
    return (
        <fieldset className="fi-sect-in grid gap-3" style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, minWidth: 0 }}>
            <legend className="sr-only">Syarat {ke}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
                <Pilih label={`Syarat ${ke}`} nilai={s.kolom} onUbah={(kolom) => onUbah({ kolom, op: "", angka: "", daftar: [], kode: "" })} isi={Object.entries(KOLOM[o]).map(([x, y]) => [x, y.nama] as const)} help={k?.ket} />
                {k && <Pilih label="Perbandingan" nilai={s.op} onUbah={(op) => onUbah({ op })} isi={daftarIsi(k.jenis === "teks" ? OP_TEKS : OP_ANGKA)} />}
                {k && k.jenis !== "teks" && <Tulis label={SATUAN[k.jenis]} nilai={s.angka} onUbah={(angka) => onUbah({ angka })} mode="decimal" maks={18} />}
            </div>
            {k?.pilih && <div role="group" aria-label={`Pilihan ${k.nama.toLowerCase()}`} style={{ maxHeight: 264, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8, padding: "4px 12px" }} className="grid sm:grid-cols-2" tabIndex={0}>{isi.length ? isi.map((n) => <label key={n} className="fi-check" style={{ minWidth: 0 }}><input type="checkbox" checked={s.daftar.includes(n)} onChange={(e) => onUbah({ daftar: e.target.checked ? [...s.daftar, n] : s.daftar.filter((x) => x !== n) })} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{n}</span></label>) : <Catatan>Belum ada isinya di data.</Catatan>}</div>}
            {k?.jenis === "teks" && !k.pilih && <IsianPanjang label={k.nama} required nilai={s.kode} onUbah={(kode) => onUbah({ kode })} baris={3} maks={4000} help="Satu baris satu kode, atau dipisah koma." />}
            {onHapus && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus syarat ${ke}`} onClick={onHapus}>Hapus syarat</Button></span>}
        </fieldset>
    );
}
function SatuContoh({ o, c, ke, kolom, onUbah, onHapus }: { o: Objek; c: IsiContoh; ke: number; kolom: readonly string[]; onUbah: (x: Partial<IsiContoh>) => void; onHapus: () => void }) {
    return (
        <fieldset className="fi-sect-in grid gap-3" style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, minWidth: 0 }}>
            <legend className="sr-only">Contoh {ke}</legend>
            <Isian><Tulis label={`Contoh ${ke}`} nilai={c.ket} onUbah={(ket) => onUbah({ ket })} maks={120} help="Nama singkat, misalnya toko besar yang telat." /><Pilih label="Hasil yang diharapkan" nilai={c.kena} onUbah={(kena) => onUbah({ kena })} isi={[["ya", "Harus kena"], ["tidak", "Tidak boleh kena"]]} /></Isian>
            {kolom.length ? <div className="grid gap-3 sm:grid-cols-3">{kolom.map((k) => <Tulis key={k} label={KOLOM[o][k].nama} wajib={false} nilai={c.isi[k] ?? ""} onUbah={(v) => onUbah({ isi: { ...c.isi, [k]: v } })} mode={KOLOM[o][k].jenis === "teks" ? undefined : "decimal"} maks={KOLOM[o][k].jenis === "teks" ? 100 : 18} help="Kosong berarti tidak ada datanya." />)}</div> : <Catatan>Pilih syaratnya dulu supaya isi contohnya bisa ditulis.</Catatan>}
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus contoh ${ke}`} onClick={onHapus}>Hapus contoh</Button></span>
        </fieldset>
    );
}
/** Kebijakan tertulis diterjemahkan SuPer AI menjadi isian di bawahnya (Q826). Tanpa layanannya orang mengisi sendiri. */
function DariKebijakan({ onIsi }: { onIsi: (x: Rancangan) => void }) {
    const [teks, setTeks] = useState(""), [sibuk, setSibuk] = useState(false), [hasil, setHasil] = useState<Rancangan | null | undefined>(undefined), [galat, setGalat] = useState(""), pendek = teks.trim().length < 20;
    const susun = async () => { setSibuk(true); setGalat(""); setHasil(undefined); try { const { rancangan } = await tindak("susunAi", { teks }) as { rancangan: Rancangan | null }; setHasil(rancangan); if (rancangan) onIsi(rancangan); } catch (e) { setGalat(pesan(e)); } finally { setSibuk(false); } };
    return (
        <Section title="Mulai dari kebijakan tertulis" subtitle="Boleh dilewati. SuPer AI mengisikan syarat dan tindakannya di bawah, lalu Anda memeriksanya.">
            <div className="fi-sect-in grid gap-3">
                <IsianPanjang label="Kebijakannya" nilai={teks} onUbah={setTeks} baris={3} maks={1500} help="Nama dan angka disamarkan sebelum dikirim. Syarat yang sudah diisi di bawah akan diganti, dan contohnya dikosongkan bila data yang diperiksa berbeda." />
                <span className="fi-btnrow"><Button busy={sibuk} disabled={pendek} disabledReason={pendek ? "Tulis kebijakannya dulu, paling sedikit 20 huruf" : undefined} onClick={() => void susun()}>Isikan rancangan</Button></span>
                {galat && <MessageStrip tone="neg" title="Belum bisa dibaca.">{galat}</MessageStrip>}
                {hasil === null && <MessageStrip tone="warn" title="SuPer AI belum bisa membacanya.">Isi sendiri di bawah, atau tulis kebijakannya lebih rinci lalu coba lagi.</MessageStrip>}
                {hasil && <MessageStrip tone="info" title="Rancangan diisikan di bawah.">Periksa tiap syarat dan angkanya.{hasil.luar.length > 0 && ` Bagian ini tidak bisa diperiksa dari data yang ada: ${hasil.luar.join("; ")}.`}</MessageStrip>}
            </div>
        </Section>
    );
}
