/*
 * Tujuan: Pengaturan Urusan Umum (owner Q473, Q487, Q513, Q527): batas nilai persetujuan pembelian, target penanganan kerusakan, hal yang diperiksa pada kendaraan, dan daftar tempat.
 * Caller: ./Umum. Dependensi: GET ?bagian=pilihan, POST setelan /api/umum. Main Functions: Atur (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Isian, pesan, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Tulis, bulat } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { PRIORITAS, uraiSetelan, type Prioritas } from "@/lib/umum/aturan";
import { angka, tindak, uang, usePilihan, type Dasar, type IsiPilihan } from "./bersama";

type S = IsiPilihan["setelan"];
const baris = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
export default function Atur({ kabar, jaga }: Dasar) {
    const [load, ulang] = usePilihan(), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengaturan" />;
    const s = d.setelan;
    return <><Tunggu load={load} ulang={ulang} label="Pengaturan" />{d.hak.atur ? <Bentuk key={s.versi} s={s} jaga={jaga} onJadi={() => { kabar("Pengaturan tersimpan."); ulang(); }} /> : <Section title="Pengaturan"><div className="fi-sect-in"><KeyValues align="start" items={[["Batas pembelian", s.batas === null ? "Belum diatur, semua diputuskan yang berwenang untuk nilai besar" : uang(s.batas)], ["Batas yang mendesak", s.batasMendesak === null ? "Sama dengan batas biasa" : uang(s.batasMendesak)], ["Jumlah penawaran", s.tawar ? `Di atas ${uang(s.tawar.dari)}, paling sedikit ${angka(s.tawar.jumlah)}` : "Tidak diwajibkan"], ...(Object.keys(PRIORITAS) as Prioritas[]).map((p) => [`Target ${PRIORITAS[p].toLowerCase()}`, `${angka(s.targetHari[p])} hari`] as [string, string]), ["Diperiksa pada kendaraan", s.cek.map((c) => c.nama).join(", ")], ["Tempat", s.lokasi.join(", ") || "Belum diisi"]]} /><Catatan>Yang mengubahnya pemilik izin mengatur Urusan Umum.</Catatan></div></Section>}</>;
}
function Bentuk({ s, jaga, onJadi }: { s: S; jaga: Jaga; onJadi: () => void }) {
    const [semula] = useState(() => ({ batas: s.batas === null ? "" : keIsian(s.batas), mendesak: s.batasMendesak === null ? "" : keIsian(s.batasMendesak), dari: s.tawar ? keIsian(s.tawar.dari) : "", jumlah: s.tawar ? String(s.tawar.jumlah) : "", target: Object.fromEntries(Object.entries(s.targetHari).map(([k, n]) => [k, String(n)])) as Record<Prioritas, string>, cek: s.cek.map((c) => ({ ...c })), lokasi: s.lokasi.join("\n") })), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState(""), ubah = beda(f, semula);
    useIsian(jaga, ubah);
    const uangIsi = (x: string) => (x.trim() ? angkaUang(x) ?? NaN : null), isi = { batas: uangIsi(f.batas), batasMendesak: uangIsi(f.mendesak), tawar: f.dari.trim() || f.jumlah.trim() ? { dari: uangIsi(f.dari), jumlah: bulat(f.jumlah) } : null, targetHari: Object.fromEntries(Object.entries(f.target).map(([k, n]) => [k, bulat(n)])), cek: f.cek, lokasi: baris(f.lokasi) }, periksa = uraiSetelan(isi), kurang = !ubah ? "Belum ada yang diubah" : typeof periksa === "string" ? periksa.replace(/\.$/, "") : undefined;
    const simpan = async () => { setSibuk(true); setSalah(""); try { await tindak("setelan", { ...isi, versi: s.versi }); jaga.isian(false); onJadi(); } catch (e) { setSalah(pesan(e)); } finally { setSibuk(false); } };
    return (
        <div className="grid gap-4">
            <Section title="Persetujuan pembelian" subtitle="Siapa yang memutuskan"><div className="fi-sect-in">
                <Catatan>Sampai batas ini diputuskan pemilik izin menyetujui pembelian. Di atasnya, atau bila batasnya kosong, diputuskan yang berwenang untuk nilai besar. Pembelian serupa dalam 14 hari dijumlahkan.</Catatan>
                <Isian><Uang label="Batas biasa" wajib={false} nilai={f.batas} onUbah={(batas) => ada({ batas })} /><Uang label="Batas yang mendesak" wajib={false} help="Kosong berarti sama dengan batas biasa." nilai={f.mendesak} onUbah={(mendesak) => ada({ mendesak })} /></Isian>
                <Isian><Uang label="Perlu beberapa penawaran di atas" wajib={false} help="Kosong berarti tidak diwajibkan." nilai={f.dari} onUbah={(dari) => ada({ dari })} /><Tulis label="Paling sedikit berapa penawaran" wajib={false} mode="numeric" maks={1} help="2 sampai 6. Yang kurang tetap bisa diajukan dengan alasan." nilai={f.jumlah} onUbah={(jumlah) => ada({ jumlah })} /></Isian>
            </div></Section>
            <Section title="Target penanganan kerusakan" subtitle="Dalam hari, dari tanggal dilaporkan"><div className="fi-sect-in"><div className="grid gap-3 sm:grid-cols-3">{(Object.keys(PRIORITAS) as Prioritas[]).map((p) => <Tulis key={p} label={PRIORITAS[p]} mode="numeric" maks={2} nilai={f.target[p]} onUbah={(x) => ada({ target: { ...f.target, [p]: x } })} />)}</div></div></Section>
            <Section title="Yang diperiksa pada kendaraan" subtitle="Hal wajib yang tidak baik menahan kendaraan"><div className="fi-sect-in">
                {f.cek.map((c, i) => { const ganti = (x: Partial<typeof c>) => ada({ cek: f.cek.map((y, n) => (n === i ? { ...y, ...x } : y)) }); return <div key={i} style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: "4px 12px" }}><div style={{ flex: "1 1 220px", minWidth: 0 }}><Tulis label={`Hal ${i + 1}`} nilai={c.nama} onUbah={(nama) => ganti({ nama })} /></div><label className="fi-check"><input type="checkbox" aria-label={`Hal ${i + 1} wajib baik`} checked={c.wajib} onChange={(e) => ganti({ wajib: e.target.checked })} /> Wajib baik</label><Button variant="tertiary" aria-label={`Hapus hal ${i + 1}`} disabled={f.cek.length < 2} disabledReason="Paling sedikit satu hal" onClick={() => ada({ cek: f.cek.filter((_, n) => n !== i) })}>Hapus</Button></div>; })}
                <span className="fi-btnrow"><Button disabled={f.cek.length >= 30} disabledReason="Paling banyak 30 hal" onClick={() => ada({ cek: [...f.cek, { nama: "", wajib: false }] })}>Tambah hal yang diperiksa</Button></span>
            </div></Section>
            <Section title="Tempat aset dan barang"><div className="fi-sect-in"><IsianPanjang label="Satu tempat tiap baris" baris={6} maks={4000} help="Muncul sebagai pilihan saat mendaftarkan dan menghitung aset." nilai={f.lokasi} onUbah={(lokasi) => ada({ lokasi })} /></div></Section>
            {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
            <span className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void simpan()}>Simpan pengaturan</Button></span>
        </div>
    );
}
