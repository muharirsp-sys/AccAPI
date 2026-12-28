/*
 * Tujuan: Isian menyusun dan mengubah rancangan alur kerja (owner Q814-Q819): langkah, petugas, batas waktu, dan ke mana tiap hasil berlanjut. Gambarnya terbentuk sendiri. SuPer AI boleh mengisikan langkahnya dari prosedur tertulis; hasilnya tetap diperiksa orang.
 * Caller: ./{Alur,Rinci}. Dependensi: GET ?bagian=bentuk, POST simpan / susunAi /api/alur, ./{isian,Gambar}. Main Functions: AlurBaru, SusunAlur. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { BATAS_ALUR as B, SIAPA_MULAI, bacaLangkah, periksaAlur } from "@/lib/alur/aturan";
import type { BentukAlur } from "@/lib/alur/lihat";
import type { RancanganAlur } from "@/lib/alur/susun";
import { Butir, tindak, useAlur, type Akun, type Dasar } from "./bersama";
import Gambar from "./Gambar";
import { SatuLangkah, dariIsi, hasilBaru, keIsi, langkahBaru, PilihPetugas, petugasKurang, type IsiLangkah, type IsiPetugas } from "./isian";
import type { DataRinci } from "./Rinci";

const tanpaKunci = (f: object) => JSON.stringify(f, (k, v) => (k === "kunci" ? undefined : v));
export function AlurBaru({ jaga, kabar, buka }: Dasar) {
    return <SusunAlur jaga={jaga} onTutup={() => buka({ bagian: "alur" })} onJadi={(t, id) => { buka({ bagian: "alur", id }); kabar(t); }} />;
}
type Prop = { d?: DataRinci; jaga: Jaga; onTutup: () => void; onJadi: (teks: string, id: string) => void };
export function SusunAlur(p: Prop) {
    const [load, ulang] = useAlur<Akun & BentukAlur>({ bagian: "bentuk" });
    return load.data ? <Formulir {...p} b={load.data} /> : <Tunggu load={load} ulang={ulang} label="Isian alur" />;
}
function Formulir({ d, b, jaga, onTutup, onJadi }: Prop & { b: Akun & BentukAlur }) {
    const r = d?.r, lanjutan = r !== undefined && r.ke > 1, [id] = useState(() => r?.id ?? uuid());
    const [semula] = useState(() => ({ nama: r?.nama ?? "", tujuan: r?.tujuan ?? "", langkah: r ? r.langkah.map(keIsi) : [langkahBaru()], pemulai: (r ? { ...r.pemulai } : { jenis: "semua", id: "", nama: "" }) as IsiPetugas, pemilikId: b.orang.some((o) => o.id === r?.pemilikId) ? r!.pemilikId : "", mulai: r?.mulai ?? b.hariIni, sampai: r?.sampai ?? "", ubahKet: r?.ubahKet ?? "" }));
    const [f, setF] = useState(semula), [terbuka, setTerbuka] = useState<string | null>(r ? null : semula.langkah[0].kode), [galat, setGalat] = useState(""), [sibuk, setSibuk] = useState(false), ubah = (x: Partial<typeof f>) => setF((l) => ({ ...l, ...x })), terisi = tanpaKunci(f) !== tanpaKunci(semula);
    useIsian(jaga, terisi);
    const baca = bacaLangkah(f.langkah.map(dariIsi)), langkah = typeof baca === "string" ? null : baca, salah = langkah ? periksaAlur(langkah) : [], mulaiBebas = f.pemulai.jenis === "semua";
    const kurang = !f.nama.trim() || !f.tujuan.trim() ? "Isi nama alur dan kegunaannya" : typeof baca === "string" ? baca : !mulaiBebas && petugasKurang(f.pemulai) ? "Pilih siapa yang boleh memulai" : !f.pemilikId ? "Pilih penanggung jawab" : !f.mulai || (f.sampai && (f.sampai < f.mulai || f.sampai < b.hariIni)) ? "Periksa tanggalnya" : undefined;
    const simpan = async () => {
        if (!langkah || kurang) return;
        setSibuk(true); setGalat("");
        try { await tindak("simpan", { ...f, id, versi: r?.versi, langkah, sampai: f.sampai || null }); jaga.isian(false); onJadi("Rancangan disimpan. Coba alurnya sebelum diajukan.", id); } catch (e) { setGalat(pesan(e)); setSibuk(false); }
    };
    const satu = (kode: string, x: Partial<IsiLangkah>) => ubah({ langkah: f.langkah.map((l) => (l.kode === kode ? { ...l, ...x } : l)) });
    /** Langkah terakhir yang jalurnya masih selesai disambungkan ke langkah baru, supaya alur berurutan tidak perlu disambung sendiri. */
    const tambah = (baru: IsiLangkah) => { const akhir = f.langkah.at(-1), h = akhir?.hasil.find((x) => !x.ke.length && !x.tutup); ubah({ langkah: [...f.langkah.map((l) => (l === akhir && h ? { ...l, hasil: l.hasil.map((x) => (x === h ? { ...x, ke: [baru.kode] } : x)) } : l)), baru] }); setTerbuka(baru.kode); };
    const geser = (i: number, arah: -1 | 1) => { const l = [...f.langkah]; [l[i], l[i + arah]] = [l[i + arah], l[i]]; ubah({ langkah: l }); };
    const hapus = (kode: string) => ubah({ langkah: f.langkah.filter((l) => l.kode !== kode).map((l) => ({ ...l, hasil: l.hasil.map((h) => ({ ...h, ke: h.ke.filter((k) => k !== kode) })) })) });
    const dariAi = (x: RancanganAlur) => { ubah({ nama: f.nama || x.nama, tujuan: f.tujuan || x.tujuan, langkah: x.langkah.map((l) => langkahBaru({ kode: l.kode, nama: l.nama, tugas: l.tugas, petugas: l.petugas ?? { jenis: "", id: "", nama: "" }, jam: l.jam === null ? "" : String(l.jam), tunggu: l.tunggu.jenis, hasil: l.hasil.map((h) => hasilBaru(h.nama, h.ke, h.tutup)), sebut: l.sebut })) }); setTerbuka(null); }, penuh = f.langkah.length >= B.langkah;
    return (
        <div className="grid gap-4">
            <div className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => jaga.tanya(onTutup)}>{r ? "Kembali ke alur" : "Kembali ke daftar"}</Button></div>
            {!r && <DariProsedur onIsi={dariAi} />}
            <Section title={r ? `Ubah ${r.nomor} versi ${r.ke}` : "Alur baru"} subtitle="Alur hanya membagi pekerjaan antarorang. Tidak ada transaksi yang dibuat atau ditahan.">
                <div className="fi-sect-in grid gap-3">
                    <Tulis label="Nama alur" nilai={f.nama} onUbah={(nama) => ubah({ nama })} maks={B.nama} />
                    <IsianPanjang label="Kegunaan" required nilai={f.tujuan} onUbah={(tujuan) => ubah({ tujuan })} maks={B.tujuan} help="Dibaca orang yang memilih alur ini saat memulai pekerjaan." />
                </div>
            </Section>
            <Section title="Langkah" subtitle="Pekerjaan dimulai dari langkah 1. Tulis menurut urutan kerjanya, supaya yang dikembalikan terbaca benar." actions={penuh ? undefined : <Button onClick={() => tambah(langkahBaru())}>Tambah langkah</Button>}>
                {f.langkah.map((l, i) => <SatuLangkah key={l.kode} l={l} ke={i + 1} semua={f.langkah} pilihan={b.pilihan} terbuka={terbuka === l.kode} onBuka={() => setTerbuka(terbuka === l.kode ? null : l.kode)} onUbah={(x) => satu(l.kode, x)} onGeser={(arah) => geser(i, arah)} onHapus={f.langkah.length > 1 ? () => hapus(l.kode) : undefined} />)}
                {b.bersama.length > 0 && !penuh && <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}><Pilih label="Tambah dari langkah bersama" wajib={false} nilai="" onUbah={(v) => { const m = b.bersama.find((x) => x.id === v); if (m) tambah(langkahBaru({ nama: m.nama, tugas: m.tugas, petugas: { ...m.petugas }, jam: String(m.jam), hasil: m.hasil.map((h) => hasilBaru(h)), bersama: { id: m.id, versi: m.versi } })); }} kosong="Pilih langkahnya" isi={b.bersama.map((m) => [m.id, m.nama] as const)} help="Isinya disalin. Bila langkah bersamanya nanti diubah, alur ini diberi tahu dan tidak berubah sendiri." /></div>}
            </Section>
            <Section title="Gambar alur" subtitle="Terbentuk sendiri dari langkah di atas."><div className="fi-sect-in grid gap-3" aria-live="polite">
                {salah.length > 0 && <MessageStrip tone="warn" title="Susunannya belum benar."><Butir isi={salah} label="Yang harus dibetulkan pada susunannya" /></MessageStrip>}
                {langkah ? <Gambar langkah={langkah} /> : <Catatan>{baca as string}</Catatan>}
            </div></Section>
            <Section title="Yang memulai dan penanggung jawab"><div className="fi-sect-in grid gap-3">
                <Isian><PilihPetugas label="Yang boleh memulai" jenis={daftarIsi(SIAPA_MULAI)} nilai={f.pemulai} pilihan={b.pilihan} onUbah={(pemulai) => ubah({ pemulai })} /></Isian>
                <Isian><PilihOrang label="Penanggung jawab" orang={b.orang} nilai={f.pemilikId} onUbah={(pemilikId) => ubah({ pemilikId })} help="Mengalihkan langkah yang tidak ada petugasnya, dan menjaga alurnya tetap sesuai." /></Isian>
                <Isian><Tanggal label="Mulai berlaku" nilai={f.mulai} onUbah={(mulai) => ubah({ mulai })} /><Tanggal label="Selesai" wajib={false} nilai={f.sampai} onUbah={(sampai) => ubah({ sampai })} dari={f.mulai > b.hariIni ? f.mulai : b.hariIni} help="Kosongkan bila tanpa tanggal akhir." /></Isian>
                {lanjutan && <IsianPanjang label="Yang berubah dan alasannya" required nilai={f.ubahKet} onUbah={(ubahKet) => ubah({ ubahKet })} maks={B.catatan} />}
            </div></Section>
            {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
            <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={!!kurang || !terisi} disabledReason={kurang ?? (terisi ? undefined : "Belum ada yang diubah")} onClick={() => void simpan()}>Simpan rancangan</Button><Button onClick={() => jaga.tanya(onTutup)}>Kembali</Button></div>
        </div>
    );
}
/** Prosedur tertulis diterjemahkan SuPer AI menjadi langkah di bawahnya (Q816). Tanpa layanannya orang mengisi sendiri. */
function DariProsedur({ onIsi }: { onIsi: (x: RancanganAlur) => void }) {
    const [teks, setTeks] = useState(""), [sibuk, setSibuk] = useState(false), [hasil, setHasil] = useState<RancanganAlur | null | undefined>(undefined), [galat, setGalat] = useState(""), pendek = teks.trim().length < 20, kosong = hasil?.langkah.filter((l) => !l.petugas || l.jam === null).length ?? 0;
    const susun = async () => { setSibuk(true); setGalat(""); setHasil(undefined); try { const { rancangan } = await tindak("susunAi", { teks }) as { rancangan: RancanganAlur | null }; setHasil(rancangan); if (rancangan) onIsi(rancangan); } catch (e) { setGalat(pesan(e)); } finally { setSibuk(false); } };
    return (
        <Section title="Mulai dari prosedur tertulis" subtitle="Boleh dilewati. SuPer AI mengisikan langkahnya di bawah, lalu Anda memeriksanya.">
            <div className="fi-sect-in grid gap-3">
                <IsianPanjang label="Prosedurnya" nilai={teks} onUbah={setTeks} baris={5} maks={3000} help="Sebut siapa yang mengerjakan tiap langkah dan batas waktunya. Nama dan angka disamarkan sebelum dikirim. Langkah yang sudah diisi di bawah akan diganti." />
                <span className="fi-btnrow"><Button busy={sibuk} disabled={pendek} disabledReason={pendek ? "Tulis prosedurnya dulu, paling sedikit 20 huruf" : undefined} onClick={() => void susun()}>Isikan langkah</Button></span>
                {galat && <MessageStrip tone="neg" title="Belum bisa dibaca.">{galat}</MessageStrip>}
                {hasil === null && <MessageStrip tone="warn" title="SuPer AI belum bisa membacanya.">Isi sendiri di bawah, atau tulis prosedurnya lebih rinci lalu coba lagi.</MessageStrip>}
                {hasil && <MessageStrip tone="info" title={`${hasil.langkah.length} langkah diisikan di bawah.`}>Periksa tiap langkahnya.{kosong > 0 && ` ${kosong} langkah belum lengkap petugas atau batas waktunya.`}{hasil.luar.length > 0 && ` Bagian ini tidak bisa dijadikan langkah: ${hasil.luar.join("; ")}.`}</MessageStrip>}
            </div>
        </Section>
    );
}
