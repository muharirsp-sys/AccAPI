/*
 * Tujuan: Memperkirakan dampak kenaikan gaji atau penambahan orang dari satu gajian nyata, per bagian dan setahun (owner Q384). Tidak ada yang disimpan dan tidak ada gaji yang berubah.
 * Caller: ./Gaji. Dependensi: GET ?bagian=komponen dan ?bagian=periode, POST simulasi /api/gaji. Main Functions: Simulasi (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { pesan } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section } from "@/components/fiori/core";
import type { Cara } from "@/lib/gaji/aturan";
import type { isiDaftar, isiKomponen } from "@/lib/gaji/lihat";
import { Uang, naikTurun, tindak, useGaji, type Dasar, type Umum } from "./bersama";

type Angka = { nama: string; kini: number; nanti: number };
type Hasil = { dasar: string; kini: number; nanti: number; orang: number; tambahan: { jabatan: string; jumlah: number; rata: number }[]; bagian: (Angka & { orang: number })[]; komponen: Angka[] };
type Arah = "naikPersen" | "turunPersen" | "naik" | "turun" | "jadi";
const ARAH: Record<Arah, string> = { naikPersen: "Naik persen", turunPersen: "Turun persen", naik: "Naik rupiah", turun: "Turun rupiah", jadi: "Menjadi" };
type Ubah = { komponenId: string; jabatanId: string; arah: Arah | ""; nilai: string };
type Tambah = { jabatanId: string; jumlah: string };
/** Yang isinya tidak lewat nilai komponen hanya bisa diandaikan dalam persen; persentase hanya diganti angkanya. */
const arahBoleh = (c: Cara | undefined): Arah[] => (c === "persen" ? ["jadi"] : c === "isian" || c === "insentif" || c === "lembur" ? ["naikPersen", "turunPersen"] : ["naikPersen", "turunPersen", "naik", "turun", "jadi"]);
export default function Simulasi({ buka }: Dasar) {
    const [daftar, ulangDaftar] = useGaji<Awaited<ReturnType<typeof isiDaftar>> & Umum>({ bagian: "periode" }), [isi, ulangIsi] = useGaji<Awaited<ReturnType<typeof isiKomponen>> & Umum>({ bagian: "komponen" });
    const [p, setP] = useState(""), [ubah, setUbah] = useState<Ubah[]>([{ komponenId: "", jabatanId: "", arah: "", nilai: "" }]), [tambah, setTambah] = useState<Tambah[]>([]), [hasil, setHasil] = useState<Hasil | null>(null), [gagal, setGagal] = useState(""), [sibuk, setSibuk] = useState(false);
    if (!daftar.data || !isi.data) return <><Tunggu load={daftar} ulang={ulangDaftar} label="Gajian" />{daftar.data && <Tunggu load={isi} ulang={ulangIsi} label="Komponen gaji" />}</>;
    const periode = daftar.data.periode.filter((x) => x.orang > 0), periodeId = p || periode[0]?.id || "", d = isi.data, caraDari = (id: string) => d.komponen.find((k) => k.id === id)?.sedang?.cara;
    if (!periode.length) return <Section title="Simulasi"><EmptyState title="Belum ada gajian yang dihitung" message="Simulasi memakai hitungan nyata satu bulan. Hitung satu gajian dulu, lalu kembali ke sini." action={<Button onClick={() => buka({ bagian: "gajian" })}>Buka Gajian</Button>} /></Section>;
    const ganti = (i: number, x: Partial<Ubah>) => { setHasil(null); setUbah(ubah.map((u, j) => (j === i ? { ...u, ...x } : u))); }, gantiT = (i: number, x: Partial<Tambah>) => { setHasil(null); setTambah(tambah.map((t, j) => (j === i ? { ...t, ...x } : t))); };
    const terisi = ubah.filter((u) => u.komponenId || u.arah || u.nilai.trim()), orang = tambah.filter((t) => t.jabatanId || t.jumlah.trim()), kurang = !terisi.length && !orang.length ? "Isi minimal satu perubahan" : terisi.some((u) => !u.komponenId || !u.arah || angkaIsian(u.nilai) === null) ? "Lengkapi perubahannya" : orang.some((t) => !t.jabatanId || !(Number(t.jumlah) >= 1)) ? "Lengkapi tambahan orangnya" : undefined;
    const hitung = async () => {
        setSibuk(true); setGagal("");
        try { setHasil(await tindak("simulasi", { periodeId, ubah: terisi.map((u) => { const n = angkaIsian(u.nilai)!, a = u.arah as Arah; return { komponenId: u.komponenId, jabatanId: u.jabatanId || null, jenis: a === "jadi" ? "jadi" : a.endsWith("Persen") ? "persen" : "tambah", nilai: a.startsWith("turun") ? -n : n }; }), tambah: orang.map((t) => ({ jabatanId: t.jabatanId, jumlah: Number(t.jumlah) })) }) as unknown as Hasil); } catch (e) { setHasil(null); setGagal(pesan(e)); } finally { setSibuk(false); }
    };
    return (
        <div className="grid gap-4">
            <Section title="Simulasi" subtitle="Tidak ada yang disimpan dan tidak ada gaji yang berubah">
                <div className="fi-sect-in" style={{ gap: 16 }}>
                    <div style={{ maxWidth: 360 }}><Pilih label="Dihitung dari gajian" isi={periode.map((x) => [x.id, x.nama] as const)} nilai={periodeId} onUbah={(v) => { setP(v); setHasil(null); }} /></div>
                    {ubah.map((u, i) => { const boleh = arahBoleh(caraDari(u.komponenId)); return (
                        <fieldset key={i} style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, padding: "12px 0 0", minWidth: 0 }}><legend className="sr-only">Perubahan {i + 1}</legend>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <Pilih label="Komponen" wajib={false} isi={d.komponen.filter((k) => k.sedang && !k.sedang.aturan.berhenti).map((k) => [k.id, k.nama] as const)} nilai={u.komponenId} onUbah={(komponenId) => ganti(i, { komponenId, arah: arahBoleh(caraDari(komponenId)).includes(u.arah as Arah) ? u.arah : "" })} />
                                <Pilih label="Untuk jabatan" wajib={false} kosong="Semua jabatan" isi={d.jabatan.map((j) => [j.id, `${j.nama}, ${j.bagian}`] as const)} nilai={u.jabatanId} onUbah={(jabatanId) => ganti(i, { jabatanId })} />
                                <Pilih label="Perubahan" wajib={false} isi={boleh.map((a) => [a, ARAH[a]] as const)} nilai={u.arah} onUbah={(a) => ganti(i, { arah: a as Arah | "" })} />
                                <Uang label={u.arah.endsWith("Persen") || caraDari(u.komponenId) === "persen" ? "Berapa persen" : "Berapa rupiah"} satuan={u.arah.endsWith("Persen") || caraDari(u.komponenId) === "persen" ? "persen" : "rupiah"} wajib={false} nilai={u.nilai} onUbah={(nilai) => ganti(i, { nilai })} />
                            </div>
                            {ubah.length > 1 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus perubahan ${i + 1}`} onClick={() => { setHasil(null); setUbah(ubah.filter((_, j) => j !== i)); }}>Hapus perubahan ini</Button></span>}
                        </fieldset>); })}
                    {tambah.map((t, i) => <fieldset key={i} style={{ border: 0, borderTop: "1px solid var(--line)", margin: 0, padding: "12px 0 0", minWidth: 0 }}><legend className="sr-only">Tambahan orang {i + 1}</legend><div className="grid gap-3 sm:grid-cols-2"><Pilih label="Tambah orang di jabatan" isi={d.jabatan.map((j) => [j.id, `${j.nama}, ${j.bagian}`] as const)} nilai={t.jabatanId} onUbah={(jabatanId) => gantiT(i, { jabatanId })} /><Tulis label="Berapa orang" mode="numeric" maks={3} help="Biayanya memakai rata-rata orang di jabatan itu." nilai={t.jumlah} onUbah={(x) => gantiT(i, { jumlah: x.replace(/\D/g, "") })} /></div><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus tambahan orang ${i + 1}`} onClick={() => { setHasil(null); setTambah(tambah.filter((_, j) => j !== i)); }}>Hapus tambahan ini</Button></span></fieldset>)}
                    <span className="fi-btnrow fi-btnrow--teks">{ubah.length < 20 && <Button onClick={() => setUbah([...ubah, { komponenId: "", jabatanId: "", arah: "", nilai: "" }])}>Perubahan lain</Button>}{tambah.length < 20 && <Button onClick={() => setTambah([...tambah, { jabatanId: "", jumlah: "" }])}>Tambahan orang</Button>}</span>
                    <span className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={sibuk || kurang !== undefined} disabledReason={kurang} onClick={() => void hitung()}>Hitung dampaknya</Button></span>
                </div>
            </Section>
            {gagal && <MessageStrip tone="neg" title="Belum bisa dihitung." onClose={() => setGagal("")}>{gagal}</MessageStrip>}
            {hasil && <div className="grid gap-4" role="status">
                <Section title="Dampaknya" subtitle={`Dibanding gaji ${hasil.dasar}, ${angka(hasil.orang)} orang`}>
                    <div className="fi-sect-in" style={{ gap: 12 }}>
                        <KeyValues items={[["Sebulan sekarang", uang(hasil.kini)], ["Sebulan sesudahnya", uang(hasil.nanti)], ["Selisih sebulan", <b key="b">{hasil.nanti === hasil.kini ? "Tidak berubah" : naikTurun(hasil.nanti - hasil.kini)}</b>], ["Selisih setahun", hasil.nanti === hasil.kini ? "Tidak berubah" : naikTurun((hasil.nanti - hasil.kini) * 12)]]} />
                        {hasil.tambahan.length > 0 && <DaftarNilai label="Tambahan orang" items={hasil.tambahan.map((t, i) => ({ key: String(i), nama: `${angka(t.jumlah)} orang ${t.jabatan}`, ket: `Rata-rata ${uang(t.rata)} per orang`, nilai: uang(t.jumlah * t.rata) }))} />}
                        <Catatan>Penghasilan ditambah yang ditanggung perusahaan. Setahun dihitung dua belas kali, belum termasuk yang hanya dibayar sekali setahun.</Catatan>
                    </div>
                </Section>
                <TabelBeda judul="Per bagian kerja" rows={hasil.bagian} /><TabelBeda judul="Per komponen yang berubah" rows={hasil.komponen} />
            </div>}
        </div>
    );
}
function TabelBeda({ judul, rows }: { judul: string; rows: (Angka & { orang?: number })[] }) {
    const selisih = (r: Angka) => (r.kini === r.nanti ? "Tidak berubah" : naikTurun(r.nanti - r.kini));
    return <ResponsiveTable title={judul} count={rows.length} rows={rows} rowKey={(r) => r.nama} empty={{ title: "Tidak ada yang berubah" }} columns={[{ key: "nama", header: "Nama", cell: (r) => <>{r.nama}{r.orang !== undefined && <div className="fi-small fi-muted">{angka(r.orang)} orang</div>}</> }, { key: "kini", header: "Sekarang", align: "end", cell: (r) => uang(r.kini) }, { key: "nanti", header: "Sesudahnya", align: "end", cell: (r) => uang(r.nanti) }, { key: "beda", header: "Selisih sebulan", align: "end", cell: selisih }]} mobileItem={(r) => <ListItem nama={r.nama} amount={uang(r.nanti)} title={selisih(r)} meta={`Sekarang ${uang(r.kini)}`} />} />;
}
