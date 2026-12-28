/*
 * Tujuan: Profil satu karyawan (owner Q343-Q352, Q357-Q359): pekerjaan, masa kerja, kode Accurate, kehadiran, cuti, pengajuan, yang harus diserahterimakan, dan riwayatnya. Data pribadi dan dokumen hanya tampil bagi yang diberi izin itu.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=profil dan ?bagian=susunan, ./Isian, ./Pengajuan, ./DaftarKerja. Main Functions: Profil (default). Side Effects: HTTP.
 */
"use client";

import { useState, type ReactNode } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { IKATAN, JENIS_BERKAS, JENIS_TUGAS, PRIBADI, type Pribadi } from "@/lib/hr/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { FormOrang } from "./Daftar";
import DaftarKerja from "./DaftarKerja";
import { FormAlasan, FormBerkas, FormCuti, FormKeluar, FormMasa, FormPindahKode, FormPribadi, FormSelesaiTugas, FormTugas, type IsiProfil, type SusunanKini } from "./Isian";
import { DaftarAjuan } from "./Pengajuan";
import { Catatan, tindak, useKaryawan, type Dasar, type Hak } from "./bersama";

type Isi = IsiProfil & { hariIni: string; hak: Hak };
type Tugas = Isi["tugas"][number];
type Berkas = NonNullable<Isi["berkas"]>[number];
type Dialog = { jenis: "ubah" | "masa" | "keluar" | "tugas" | "pribadi" | "cuti" } | { jenis: "berkas"; lama?: Berkas } | { jenis: "tutupBerkas"; b: Berkas } | { jenis: "batalMasa"; id: string; nama: string } | { jenis: "batalTugas" | "selesaiTugas"; t: Tugas } | { jenis: "kode"; kode: string };
const masa = (mulai: string, selesai: string | null) => `${tanggalWita(mulai)} ${selesai ? `sampai ${tanggalWita(selesai)}` : "sampai sekarang"}`;
/** Kalimat pekerjaan yang masih dipegang; kosong = tidak ada yang perlu diserahkan. */
const daftarSisa = (s: Isi["sisa"]) => [s.toko && `${angka(s.toko)} toko di jadwal kunjungan`, s.nota && `${angka(s.nota)} nota belum lunas, ${uang(s.nilai)}`, s.kasus && `${angka(s.kasus)} kasus yang ditangani`, s.jalan && `${angka(s.jalan)} pengiriman belum ditutup`, s.insentif && `${angka(s.insentif)} insentif belum dibayar`, s.barang && `${angka(s.barang)} barang perusahaan`, s.rapat && `${angka(s.rapat)} keputusan rapat yang belum selesai`, s.pimpin && `${angka(s.pimpin)} rapat yang dipimpin atau dicatatnya`,
    s.dokumen && `${angka(s.dokumen)} dokumen kantor yang diurusnya`, s.rutin && `${angka(s.rutin)} biaya rutin yang dipantaunya`, s.cek && `${angka(s.cek)} ruangan dan tempat yang diperiksanya`, s.rusak && `${angka(s.rusak)} perbaikan yang ditanganinya`].filter((x): x is string => Boolean(x));
export default function Profil({ id, kabar, jaga, buka }: Dasar & { id: string }) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "profil", id }), [susunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data, s = susunan.data, [di, setDi] = useState<Dialog | null>(null);
    const kembali = <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "karyawan" })}>Kembali ke daftar</Button></span>;
    if (!d) return <div className="grid gap-4">{kembali}<Tunggu load={load} ulang={ulang} label="Profil karyawan" /></div>;
    const { karyawan: k, hak } = d, sahMasa = d.masa.filter((m) => !m.batalAlasan), kini = sahMasa.find((m) => !m.selesai), keluar = sahMasa.length > 0 && !kini && sahMasa[0].selesai! < d.hariIni, berlaku = (t: Tugas) => !t.batalAlasan && (!t.selesai || t.selesai >= d.hariIni), utama = d.tugas.find((t) => t.jenis === "utama" && berlaku(t) && t.mulai <= d.hariIni) ?? d.tugas.find((t) => t.jenis === "utama" && berlaku(t));
    const tutup = () => setDi(null), jadi = (x: string) => { tutup(); kabar(x); ulang(); }, form = { jaga, onTutup: tutup, onJadi: jadi }, sisa = daftarSisa(d.sisa), kelola = hak.kelola, jalan = d.rangkaian.filter((r) => r.status === "berjalan"), lain = d.tugas.filter((t) => t !== utama && berlaku(t)), lalu = d.tugas.filter((t) => !berlaku(t));
    return (
        <div className="grid gap-4">
            {kembali}
            <Tunggu load={load} ulang={ulang} label="Profil karyawan" />
            <Section title={k.nama} subtitle={`Nomor karyawan ${k.nomor}`} actions={kelola ? <Button onClick={() => setDi({ jenis: "ubah" })}>Ubah data</Button> : undefined}>
                <div className="fi-sect-in" style={{ gap: 12 }}>
                    <KeyValues align="start" items={[["Status kerja", kini ? `${IKATAN[kini.ikatan]}${kini.ikatanSampai ? `, sampai ${tanggalWita(kini.ikatanSampai)}` : ""}` : keluar ? `Keluar ${tanggalWita(sahMasa[0].selesai)}` : "Belum diisi"], ["Bekerja sejak", sahMasa[0] ? tanggalWita(sahMasa[0].awal) : "Belum diisi"], ["Jabatan", utama ? `${utama.jabatan}, ${utama.bagian}` : "Belum diisi"], ["Atasan", utama?.atasan || "Belum diisi"], ["Nomor ponsel", k.noHp || "Belum diisi"], ["Akun aplikasi", d.akun ? `${d.akun.nama}${d.akun.nonaktif ? " (sudah nonaktif)" : ""}` : "Belum dihubungkan"], ["Nomor di mesin absensi", k.nomorMesin || "Belum diisi"]]} />
                    {keluar && d.akun && !d.akun.nonaktif && <MessageStrip tone="warn" title="Akun aplikasinya masih aktif.">Minta Admin menonaktifkan akun {d.akun.nama} di Akun pengguna.</MessageStrip>}
                </div>
            </Section>
            {jalan.map((r) => <DaftarKerja key={r.id} r={r} hariIni={d.hariIni} kelola={kelola} jaga={jaga} bernama={false} onSelesai={jadi} />)}
            <Section title="Jabatan dan tugas" actions={kelola && !keluar ? <Button disabled={!s} disabledReason={s ? undefined : "Daftar jabatan masih dimuat"} onClick={() => setDi({ jenis: "tugas" })}>{utama ? "Pindah atau tambah tugas" : "Tetapkan jabatan"}</Button> : undefined}>
                {!utama && !lain.length ? <EmptyState title="Jabatannya belum ditetapkan" message="Tanpa jabatan dan atasan, cuti dan lemburnya langsung menunggu HRD." /> : <ul style={POLOS}>{[...(utama ? [utama] : []), ...lain].map((t) => <SatuTugas key={t.id} t={t} hariIni={d.hariIni}>{kelola && <span className="fi-btnrow fi-btnrow--teks">{t.jenis !== "utama" && <Button aria-label={`Ubah tanggal selesai ${t.jabatan}`} onClick={() => setDi({ jenis: "selesaiTugas", t })}>Ubah tanggal selesai</Button>}<Button variant="tertiary" aria-label={`Salah catat, ${t.jabatan}`} onClick={() => setDi({ jenis: "batalTugas", t })}>Salah catat</Button></span>}</SatuTugas>)}</ul>}
                {lalu.length > 0 && <Lipat label={`${lalu.length} penugasan sebelumnya`}><ul style={POLOS}>{lalu.map((t) => <SatuTugas key={t.id} t={t} hariIni={d.hariIni} />)}</ul></Lipat>}
                {d.bawahan.length > 0 && <div className="fi-sect-in"><Catatan>Atasan dari {d.bawahan.map((b) => b.nama).join(", ")}.</Catatan></div>}
            </Section>
            <Section title="Masa kerja" actions={kelola ? <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => setDi({ jenis: "masa" })}>{kini ? "Ganti status" : sahMasa.length ? "Bekerja kembali" : "Catat masa kerja"}</Button>{kini && <Button variant="tertiary" onClick={() => setDi({ jenis: "keluar" })}>Karyawan keluar</Button>}</span> : undefined}>
                {!d.masa.length ? <EmptyState title="Tanggal masuknya belum dicatat" message="Dipakai menghitung hak cuti dan mengingatkan kontrak yang akan berakhir." /> : <ul style={POLOS}>{d.masa.map((m) => <Baris key={m.id} judul={IKATAN[m.ikatan]} ket={`${masa(m.mulai, m.selesai)}${m.ikatanSampai ? `, ${m.ikatan === "percobaan" ? "masa percobaan" : "kontrak"} berakhir ${tanggalWita(m.ikatanSampai)}` : ""}`} lencana={m.batalAlasan ? <StatusBadge tone="neu">Dibatalkan</StatusBadge> : undefined}>{(m.batalAlasan || m.sebab) && <Catatan>{m.batalAlasan || m.sebab}</Catatan>}{kelola && m === sahMasa[0] && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Salah catat, ${IKATAN[m.ikatan].toLowerCase()} mulai ${tanggalWita(m.mulai)}`} onClick={() => setDi({ jenis: "batalMasa", id: m.id, nama: `${IKATAN[m.ikatan]}, ${masa(m.mulai, m.selesai)}` })}>Salah catat</Button></span>}</Baris>)}</ul>}
            </Section>
            {sisa.length > 0 && <Section title="Masih dipegang" subtitle="Diserahkan ke orang lain bila pindah atau keluar"><div className="fi-sect-in"><ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{sisa.map((x) => <li key={x}>{x}</li>)}</ul></div></Section>}
            <Section title="Kehadiran dan cuti" subtitle="Kehadiran bulan ini" actions={kelola ? <Button onClick={() => setDi({ jenis: "cuti" })}>Ubah jatah cuti</Button> : undefined}>
                <div className="fi-sect-in"><KeyValues items={[["Hadir", `${d.hadir.hadir} hari`], ["Terlambat", d.hadir.telat ? `${d.hadir.telat} kali, ${angka(d.hadir.menitTelat)} menit` : "Tidak pernah"], ["Cuti, izin, dan sakit", `${d.hadir.cuti + d.hadir.izin + d.hadir.sakit} hari`], ["Belum ada catatan", `${d.hadir.belum} hari`], [`Sisa cuti ${d.hariIni.slice(0, 4)}`, d.saldo ? `${d.saldo.sisa} dari ${d.saldo.jatah + d.saldo.ubahan} hari` : "Belum bisa dihitung"]]} />{!d.saldo && <Catatan>{sahMasa.length ? "Jatah cuti tahunan belum diisi di Pengaturan." : "Tanggal masuknya belum dicatat."}</Catatan>}</div>
            </Section>
            {d.ajuan.length > 0 && <Section title="Pengajuan"><DaftarAjuan bernama={false} rows={d.ajuan} pihak={(a) => ({ pemohon: a.karyawanId === hak.karyawanId, atasan: a.atasanId === hak.karyawanId && a.atasanId !== null, hrd: kelola, wakil: kelola && !a.berakun })} hariIni={d.hariIni} jaga={jaga} kirim={tindak} onSelesai={jadi} /></Section>}
            {d.pribadi && <Section title="Data pribadi" subtitle="Hanya terbaca petugas yang diberi izin dan orangnya sendiri" actions={<Button onClick={() => setDi({ jenis: "pribadi" })}>Ubah data pribadi</Button>}><div className="fi-sect-in"><KeyValues align="start" items={(Object.keys(PRIBADI) as Pribadi[]).map((x) => [PRIBADI[x], (x === "lahir_tanggal" && d.pribadi![x] ? tanggalWita(d.pribadi![x]) : d.pribadi![x]) || "Belum diisi"])} /></div></Section>}
            {d.berkas && <Section title="Dokumen" actions={<Button onClick={() => setDi({ jenis: "berkas" })}>Tambah dokumen</Button>}>
                {!d.berkas.length ? <EmptyState title="Belum ada dokumen" message="Kontrak, identitas, SIM, dan sertifikat disimpan di sini. Yang punya masa berlaku diingatkan sebelum habis." /> : <ul style={POLOS}>{d.berkas.map((b) => (
                    <Baris key={b.id} judul={b.judul} ket={[JENIS_BERKAS[b.jenis], b.nomor && `nomor ${b.nomor}`, b.berlakuSampai && `berlaku sampai ${tanggalWita(b.berlakuSampai)}`].filter(Boolean).join(", ")} lencana={b.status !== "aktif" ? <StatusBadge tone="neu">Tidak dipakai lagi</StatusBadge> : b.berlakuSampai && b.berlakuSampai < d.hariIni ? <StatusBadge tone="neg">Sudah habis</StatusBadge> : undefined}>
                        {b.alasan && <Catatan>{b.alasan}</Catatan>}
                        <span className="fi-btnrow fi-btnrow--teks">{b.ada ? <a className="fi-btn fi-btn--tertiary" aria-label={`Buka ${b.judul}`} href={`/api/karyawan/berkas/${b.id}`} target="_blank" rel="noreferrer">Buka</a> : <span className="fi-small fi-muted">Berkasnya belum dilampirkan</span>}{b.status === "aktif" && <><Button variant="tertiary" aria-label={`Perbarui ${b.judul}`} onClick={() => setDi({ jenis: "berkas", lama: b })}>Perbarui</Button><Button variant="tertiary" aria-label={`Tidak dipakai lagi: ${b.judul}`} onClick={() => setDi({ jenis: "tutupBerkas", b })}>Tidak dipakai lagi</Button></>}</span>
                    </Baris>))}</ul>}
            </Section>}
            <Section title="Kode di Accurate" subtitle="Dipakai membaca penjualan, kunjungan, dan insentifnya">{!d.kode.length ? <EmptyState title="Tidak punya kode di Accurate" message="Wajar untuk orang kantor, gudang, dan pengemudi." /> : <ul style={POLOS}>{d.kode.map((x) => <Baris key={x.kode} judul={<span className="fi-kode">{x.kode}</span>} ket={[x.nama, x.divisi].filter(Boolean).join(", ")} lencana={x.nonaktif ? <StatusBadge tone="neu">Nonaktif di Accurate</StatusBadge> : undefined}>{kelola && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" disabled={!s} disabledReason={s ? undefined : "Daftar karyawan masih dimuat"} aria-label={`Bukan milik orang ini, ${x.kode}`} onClick={() => setDi({ jenis: "kode", kode: x.kode })}>Bukan milik orang ini</Button></span>}</Baris>)}</ul>}</Section>
            <Riwayat rows={d.jejak} />
            {di?.jenis === "ubah" && <FormOrang lama={k} jaga={jaga} onTutup={tutup} onJadi={(_id, x) => jadi(x)} />}
            {di?.jenis === "masa" && <FormMasa k={k} masa={d.masa} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "keluar" && kini && <FormKeluar k={k} masa={kini} sisa={sisa} {...form} />}
            {di?.jenis === "tugas" && s && <FormTugas k={k} utama={utama} s={s} {...form} />}
            {di?.jenis === "selesaiTugas" && <FormSelesaiTugas t={di.t} {...form} />}
            {di?.jenis === "pribadi" && d.pribadi && <FormPribadi k={k} pribadi={d.pribadi} {...form} />}
            {di?.jenis === "berkas" && <FormBerkas k={k} lama={di.lama} {...form} />}
            {di?.jenis === "cuti" && <FormCuti k={k} tahun={Number(d.hariIni.slice(0, 4))} {...form} />}
            {di?.jenis === "kode" && s && <FormPindahKode k={k} kode={di.kode} orang={s.orang} {...form} />}
            {di?.jenis === "batalMasa" && <FormAlasan judul="Batalkan catatan masa kerja?" ket={`${di.nama}. Status kerja sebelumnya berlaku lagi bila ada.`} tombol="Batalkan catatan" label="Apa yang salah catat" jaga={jaga} onTutup={tutup} onKirim={async (alasan) => { await tindak("batalMasa", { id: di.id, alasan }); jadi("Catatan masa kerja dibatalkan."); }} />}
            {di?.jenis === "batalTugas" && <FormAlasan judul="Batalkan catatan penugasan?" ket={`${JENIS_TUGAS[di.t.jenis]} ${di.t.jabatan}, ${masa(di.t.mulai, di.t.selesai)}.${di.t.jenis === "utama" ? " Jabatan sebelumnya berlaku lagi bila ada." : ""}`} tombol="Batalkan catatan" label="Apa yang salah catat" jaga={jaga} onTutup={tutup} onKirim={async (alasan) => { await tindak("batalTugas", { id: di.t.id, alasan }); jadi("Catatan penugasan dibatalkan."); }} />}
            {di?.jenis === "tutupBerkas" && <FormAlasan judul="Dokumen ini tidak dipakai lagi?" ket={`${di.b.judul}. Berkasnya tetap tersimpan, tetapi tidak diingatkan lagi.`} tombol="Tandai tidak dipakai" jaga={jaga} onTutup={tutup} onKirim={async (alasan) => { await tindak("tutupBerkas", { id: di.b.id, alasan }); jadi(`${di.b.judul} ditandai tidak dipakai lagi.`); }} />}
        </div>
    );
}
function SatuTugas({ t, hariIni, children }: { t: Tugas; hariIni: string; children?: ReactNode }) {
    return (
        <Baris judul={`${t.jabatan}, ${t.bagian}`} ket={`${JENIS_TUGAS[t.jenis]}. ${masa(t.mulai, t.selesai)}`} lencana={t.batalAlasan ? <StatusBadge tone="neu">Dibatalkan</StatusBadge> : t.mulai > hariIni ? <StatusBadge tone="info">Belum mulai</StatusBadge> : undefined}>
            <Catatan>{[t.divisi.length && `Divisi ${t.divisi.join(", ")}`, t.area && `area ${t.area}`, t.atasan && `atasan ${t.atasan}`, t.pengarah.length && `arahan dari ${t.pengarah.map((p) => p.nama).join(", ")}`].filter(Boolean).join(", ") || "Divisi dan atasannya belum diisi"}. {t.batalAlasan || t.alasan}</Catatan>{children}
        </Baris>
    );
}
function Lipat({ label, children }: { label: string; children: ReactNode }) {
    const [buka, setBuka] = useState(false);
    return <><div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={buka} onClick={() => setBuka(!buka)}>{buka ? "Sembunyikan" : "Lihat"} {label}</Button></span></div>{buka && children}</>;
}
function Riwayat({ rows }: { rows: Isi["jejak"] }) {
    const [n, setN] = useState(10);
    return <Section title="Riwayat perubahan">{!rows.length ? <EmptyState title="Belum ada perubahan" /> : <ul style={POLOS}>{rows.slice(0, n).map((r) => <li key={r.id} className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 2 }}><span style={{ overflowWrap: "anywhere" }}>{r.keterangan}</span><span className="fi-small fi-muted">{waktuWita(r.pada)} WITA, {r.oleh}</span></li>)}</ul>}{rows.length > n && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setN(n + 30)}>Tampilkan yang lebih lama</Button></span>}</Section>;
}
