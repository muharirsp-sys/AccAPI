/*
 * Tujuan: Susunan perusahaan (owner Q347, Q350): bagian, jabatan beserta jumlah posisinya, siapa melapor ke siapa, posisi kosong, dan tugas tambahan yang sedang berjalan.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=susunan, POST bagian|jabatan /api/karyawan. Main Functions: Susunan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { JENIS_TUGAS } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";
import type { SusunanKini } from "./Isian";
import { Catatan, Pilih, Tulis, bulat, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = SusunanKini & { hariIni: string; hak: Hak };
type Bagian = Isi["bagian"][number];
type Jabatan = Isi["jabatan"][number];
type Dialog = { jenis: "bagian"; b?: Bagian } | { jenis: "jabatan"; j?: Jabatan; bagianId: string };
export default function Susunan({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "susunan" }), d = load.data, [di, setDi] = useState<Dialog | null>(null), [lama, setLama] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Susunan" />;
    const kelola = d.hak.kelola, kosong = d.jabatan.filter((j) => j.aktif && j.kosong > 0), tanpa = d.orang.filter((o) => !o.jabatanId).length, puncak = d.orang.filter((o) => !o.atasanId && o.bawahan > 0), nonaktif = d.bagian.filter((b) => !b.aktif).length + d.jabatan.filter((j) => !j.aktif).length, profil = (id: string) => buka({ bagian: "karyawan", id });
    const jadi = (x: string) => { setDi(null); kabar(x); ulang(); }, form = { jaga, onTutup: () => setDi(null), onJadi: jadi }, tambah = kelola ? <Button onClick={() => setDi({ jenis: "bagian" })}>Tambah bagian</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Susunan" />
            {kosong.length > 0 && <Section title="Posisi kosong" subtitle={`${angka(kosong.reduce((n, j) => n + j.kosong, 0))} posisi belum terisi`}><div className="fi-sect-in"><DaftarNilai label="Posisi kosong" items={kosong.map((j) => ({ key: j.id, nama: j.nama, ket: d.bagian.find((b) => b.id === j.bagianId)?.nama, nilai: `${angka(j.kosong)} dari ${angka(j.posisi)}` }))} /></div></Section>}
            {tanpa > 0 && <Catatan>{angka(tanpa)} karyawan belum punya jabatan. Tetapkan lewat profilnya.</Catatan>}
            <div className="fi-btnrow fi-btnrow--teks" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>Bagian dan jabatan</h2>{d.bagian.length > 0 && tambah}</div>
            {!d.bagian.length ? <EmptyState title="Belum ada bagian" message="Mulai dari bagian, misalnya Penjualan atau Gudang, lalu isi jabatan dan jumlah posisinya." action={tambah} /> : d.bagian.filter((b) => b.aktif || lama).map((b) => { const isi = d.jabatan.filter((j) => j.bagianId === b.id && (j.aktif || lama)); return (
                <Section key={b.id} title={b.nama} subtitle={[!b.aktif && "Tidak dipakai lagi", b.indukId && `Di bawah ${d.bagian.find((x) => x.id === b.indukId)?.nama ?? "bagian lain"}`].filter(Boolean).join(". ") || undefined} actions={kelola ? <span className="fi-btnrow fi-btnrow--teks">{b.aktif && <Button aria-label={`Tambah jabatan di ${b.nama}`} onClick={() => setDi({ jenis: "jabatan", bagianId: b.id })}>Tambah jabatan</Button>}<Button variant="tertiary" aria-label={`Ubah bagian ${b.nama}`} onClick={() => setDi({ jenis: "bagian", b })}>Ubah</Button></span> : undefined}>
                    {!isi.length ? <EmptyState title="Belum ada jabatan" /> : <ul style={POLOS}>{isi.map((j) => <Baris key={j.id} judul={j.nama} ket={`${angka(j.terisi)} orang${j.posisi ? ` dari ${angka(j.posisi)} posisi` : ", jumlah posisinya belum diisi"}${j.minimalHadir ? `, paling sedikit ${angka(j.minimalHadir)} harus hadir` : ""}`} lencana={<span className="fi-btnrow fi-btnrow--teks">{!j.aktif ? <StatusBadge tone="neu">Tidak dipakai lagi</StatusBadge> : j.kosong ? <StatusBadge tone="warn">{angka(j.kosong)} kosong</StatusBadge> : null}{kelola && <Button variant="tertiary" aria-label={`Ubah jabatan ${j.nama}`} onClick={() => setDi({ jenis: "jabatan", j, bagianId: b.id })}>Ubah</Button>}</span>} />)}</ul>}
                </Section>); })}
            {nonaktif > 0 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => setLama(!lama)}>{lama ? "Sembunyikan yang tidak dipakai" : `Tampilkan ${angka(nonaktif)} yang tidak dipakai lagi`}</Button></span>}
            <Section title="Siapa melapor ke siapa">{!puncak.length ? <EmptyState title="Atasannya belum diisi" message="Diisi bersama jabatan di profil tiap karyawan. Atasan menyetujui cuti, izin, dan lembur." /> : <ul style={POLOS}>{puncak.map((o) => <Cabang key={o.id} o={o} orang={d.orang} dalam={0} buka={profil} />)}</ul>}</Section>
            {d.tambahan.length > 0 && <Section title="Tugas tambahan dan sementara"><ul style={POLOS}>{d.tambahan.map((t) => <Baris key={t.id} judul={t.nama} ket={`${JENIS_TUGAS[t.jenis]} ${t.jabatan}${t.divisi.length ? `, ${t.divisi.join(", ")}` : ""}${t.selesai ? `, sampai ${tanggalWita(t.selesai)}` : ""}`} lencana={<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka profil ${t.nama}`} onClick={() => profil(t.karyawanId)}>Buka profil</Button></span>} />)}</ul></Section>}
            {di?.jenis === "bagian" && <FormBagian b={di.b} semua={d.bagian} {...form} />}
            {di?.jenis === "jabatan" && <FormJabatan j={di.j} bagianId={di.bagianId} semua={d.bagian} {...form} />}
        </div>
    );
}
type Orang = Isi["orang"][number];
/** Dua tingkat pertama langsung terbuka; sisanya dibuka satu per satu supaya daftarnya tidak memanjang. */
function Cabang({ o, orang, dalam, buka }: { o: Orang; orang: Orang[]; dalam: number; buka: (id: string) => void }) {
    const [lihat, setLihat] = useState(dalam < 1), anak = orang.filter((x) => x.atasanId === o.id);
    return (
        <li>
            <div className="fi-btnrow fi-btnrow--teks" style={{ borderTop: "1px solid var(--line)", padding: "6px 16px", paddingLeft: 16 + Math.min(dalam, 5) * 14 }}>
                <Button variant="tertiary" onClick={() => buka(o.id)}><span style={{ whiteSpace: "normal", textAlign: "left" }}>{o.nama}</span></Button><span className="fi-small fi-muted" style={{ flex: "1 1 120px", minWidth: 0, overflowWrap: "anywhere" }}>{[o.jabatan || "Jabatan belum diisi", o.divisi.join(", ")].filter(Boolean).join(", ")}</span>
                {anak.length > 0 && <Button aria-expanded={lihat} aria-label={lihat ? `Tutup daftar tim ${o.nama}` : `${angka(anak.length)} orang di tim ${o.nama}, buka daftarnya`} onClick={() => setLihat(!lihat)}>{lihat ? "Tutup" : `${angka(anak.length)} orang`}</Button>}
            </div>
            {lihat && dalam < 12 && anak.length > 0 && <ul style={POLOS}>{anak.map((x) => <Cabang key={x.id} o={x} orang={orang} dalam={dalam + 1} buka={buka} />)}</ul>}
        </li>
    );
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
function FormBagian({ b, semua, jaga, onTutup, onJadi }: Bentuk & { b?: Bagian; semua: Bagian[] }) {
    const semula = { nama: b?.nama ?? "", indukId: b?.indukId ?? "", aktif: b?.aktif ?? true }, [f, setF] = useState(semula), [id] = useState(() => b?.id ?? uuid());
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={b ? "Ubah bagian" : "Tambah bagian"} confirmLabel="Simpan bagian" confirmDisabled={f.nama.trim() ? undefined : "Isi nama bagiannya"} onConfirm={async () => { await tindak("bagian", { id, ...f, indukId: f.indukId || null }); onJadi(`Bagian ${f.nama.trim()} tersimpan.`); }}>
            <Tulis label="Nama bagian" nilai={f.nama} onUbah={(nama) => setF({ ...f, nama })} /><Pilih label="Di bawah bagian" wajib={false} kosong="Tidak ada" isi={semua.filter((x) => x.aktif && x.id !== b?.id).map((x) => [x.id, x.nama] as const)} nilai={f.indukId} onUbah={(indukId) => setF({ ...f, indukId })} />
            {b && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => setF({ ...f, aktif: e.target.checked })} /> Masih dipakai</label>}
        </DialogIsian>
    );
}
function FormJabatan({ j, bagianId, semua, jaga, onTutup, onJadi }: Bentuk & { j?: Jabatan; bagianId: string; semua: Bagian[] }) {
    const semula = { nama: j?.nama ?? "", bagianId, tingkat: String(j?.tingkat ?? 5), posisi: String(j?.posisi ?? ""), minimalHadir: String(j?.minimalHadir ?? 0), aktif: j?.aktif ?? true }, [f, setF] = useState(semula), [id] = useState(() => j?.id ?? uuid()), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), posisi = bulat(f.posisi || "0"), minimalHadir = bulat(f.minimalHadir || "0");
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={j ? "Ubah jabatan" : "Tambah jabatan"} confirmLabel="Simpan jabatan" confirmDisabled={!f.nama.trim() ? "Isi nama jabatannya" : posisi === null || posisi < 0 || minimalHadir === null || minimalHadir < 0 ? "Jumlah posisi dan yang harus hadir diisi angka" : undefined} onConfirm={async () => { await tindak("jabatan", { id, nama: f.nama, bagianId: f.bagianId, tingkat: Number(f.tingkat), posisi, minimalHadir, aktif: f.aktif }); onJadi(`Jabatan ${f.nama.trim()} tersimpan.`); }}>
            <Isian><Tulis label="Nama jabatan" nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Pilih label="Bagian" isi={semua.filter((x) => x.aktif || x.id === f.bagianId).map((x) => [x.id, x.nama] as const)} nilai={f.bagianId} onUbah={(v) => { if (v) ada({ bagianId: v }); }} />
                <Tulis label="Jumlah posisi" wajib={false} mode="numeric" maks={4} help="Untuk mengetahui yang kosong. Boleh 0 bila belum ditentukan." nilai={f.posisi} onUbah={(v) => ada({ posisi: v })} /><Tulis label="Paling sedikit harus hadir" wajib={false} mode="numeric" maks={4} help="Diperingatkan saat ada yang mengajukan cuti." nilai={f.minimalHadir} onUbah={(v) => ada({ minimalHadir: v })} />
                <Pilih label="Urutan tingkat" help="1 paling atas." isi={Array.from({ length: 9 }, (_, i) => [String(i + 1), String(i + 1)] as const)} nilai={f.tingkat} onUbah={(v) => { if (v) ada({ tingkat: v }); }} /></Isian>
            {j && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => ada({ aktif: e.target.checked })} /> Masih dipakai</label>}
        </DialogIsian>
    );
}
