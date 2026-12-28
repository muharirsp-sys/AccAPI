/*
 * Tujuan: Formulir di profil karyawan (owner Q345, Q348, Q349, Q351, Q354, Q357, Q358, Q368): masa kerja, keluar, penugasan, data pribadi, dokumen, jatah cuti, memindahkan kode, dan membatalkan catatan yang salah.
 * Caller: ./Profil. Dependensi: POST mulaiMasa|akhiriMasa|tugas|akhiriTugas|pribadi|berkas|cuti|kode /api/karyawan. Main Functions: FormMasa, FormKeluar, FormTugas, FormSelesaiTugas, FormPribadi, FormBerkas, FormCuti, FormPindahKode, FormAlasan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { FormField } from "@/components/fiori/interactive";
import { IKATAN, JENIS_BERKAS, JENIS_TUGAS, PRIBADI, geser, type JenisTugas, type Pribadi } from "@/lib/hr/aturan";
import type { isiProfil, isiSusunan } from "@/lib/hr/lihat";
import { tanggalWita } from "@/lib/tampil";
import { IsianPribadi } from "./Pengajuan";
import { IsianBerkas, Pilih, PilihOrang, Tanggal, Tulis, bulat, daftarIsi, tindak, uuid } from "./bersama";

export type IsiProfil = NonNullable<Awaited<ReturnType<typeof isiProfil>>>;
export type SusunanKini = Awaited<ReturnType<typeof isiSusunan>>;
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
type K = IsiProfil["karyawan"];
const beda = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

export function FormMasa({ k, masa, hariIni, jaga, onTutup, onJadi }: Bentuk & { k: K; masa: IsiProfil["masa"]; hariIni: string }) {
    const sah = masa.filter((m) => !m.batalAlasan), kini = sah.find((m) => !m.selesai), semula = { ikatan: "", mulai: "", awal: "", ikatanSampai: "", sebab: "", rangkaian: true }, [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const berakhir = f.ikatan === "kontrak" || f.ikatan === "percobaan", baru = !kini && f.mulai !== "" && f.mulai >= geser(hariIni, -31);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={kini ? "Ganti status kerja" : sah.length ? "Bekerja kembali" : "Catat masa kerja"} description={kini ? `${k.nama} sekarang ${IKATAN[kini.ikatan].toLowerCase()} sejak ${tanggalWita(kini.mulai)}. Status itu berakhir sehari sebelum tanggal yang baru.` : k.nama} confirmLabel="Simpan status kerja"
            confirmDisabled={!f.ikatan ? "Pilih status kerjanya" : !f.mulai ? "Isi tanggal mulainya" : berakhir && !f.ikatanSampai ? "Isi tanggal berakhirnya" : undefined}
            onConfirm={async () => { await tindak("mulaiMasa", { id, karyawanId: k.id, ikatan: f.ikatan, mulai: f.mulai, awal: kini ? null : f.awal || null, ikatanSampai: f.ikatanSampai || null, sebab: f.sebab, rangkaian: baru && f.rangkaian }); onJadi(baru && f.rangkaian ? "Status kerja tersimpan dan daftar pekerjaan karyawan masuk sudah dibuat." : "Status kerja tersimpan."); }}>
            <Isian><Pilih label="Status kerja" isi={daftarIsi(IKATAN)} nilai={f.ikatan} onUbah={(ikatan) => ada({ ikatan, ...(ikatan === "tetap" ? { ikatanSampai: "" } : {}) })} /><Tanggal label="Mulai tanggal" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />
                {f.ikatan && f.ikatan !== "tetap" && <Tanggal label={f.ikatan === "percobaan" ? "Masa percobaan berakhir" : f.ikatan === "kontrak" ? "Kontrak berakhir" : "Sampai tanggal"} wajib={berakhir} dari={f.mulai || undefined} nilai={f.ikatanSampai} onUbah={(ikatanSampai) => ada({ ikatanSampai })} />}
                {!kini && <Tanggal label="Hari pertama bekerja" wajib={false} sampai={f.mulai || undefined} help="Isi bila lebih awal daripada status ini. Dipakai menghitung hak cuti." nilai={f.awal} onUbah={(awal) => ada({ awal })} />}</Isian>
            <IsianPanjang label="Keterangan" maks={300} nilai={f.sebab} onUbah={(sebab) => ada({ sebab })} />
            {baru && <label className="fi-check"><input type="checkbox" checked={f.rangkaian} onChange={(e) => ada({ rangkaian: e.target.checked })} /> Buat daftar pekerjaan karyawan masuk</label>}
        </DialogIsian>
    );
}
export function FormKeluar({ k, masa, sisa, jaga, onTutup, onJadi }: Bentuk & { k: K; masa: IsiProfil["masa"][number]; sisa: readonly string[] }) {
    const [f, setF] = useState({ selesai: "", sebab: "" });
    return (
        <DialogIsian jaga={jaga} terisi={f.selesai + f.sebab !== ""} open onClose={onTutup} title={`${k.nama} keluar?`} description="Jabatannya ikut berakhir dan daftar pekerjaan karyawan keluar dibuat. Akun aplikasinya tidak dinonaktifkan otomatis." cancelLabel="Kembali" tone="negative" confirmLabel="Catat keluar" confirmDisabled={!f.selesai ? "Isi hari terakhir bekerja" : !f.sebab.trim() ? "Isi sebabnya" : undefined}
            onConfirm={async () => { await tindak("akhiriMasa", { id: masa.id, ...f }); onJadi(`Hari terakhir ${k.nama} tercatat ${tanggalWita(f.selesai)}.`); }}>
            {sisa.length > 0 && <div><b>Yang harus diserahkan ke orang lain</b><ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{sisa.map((s) => <li key={s}>{s}</li>)}</ul></div>}
            <Tanggal label="Hari terakhir bekerja" dari={masa.mulai} nilai={f.selesai} onUbah={(selesai) => setF({ ...f, selesai })} /><IsianPanjang label="Sebabnya" required maks={300} nilai={f.sebab} onUbah={(sebab) => setF({ ...f, sebab })} />
        </DialogIsian>
    );
}
export function FormTugas({ k, utama, s, jaga, onTutup, onJadi }: Bentuk & { k: K; /** Jabatan utama yang sekarang; isinya jadi awal formulir. */ utama?: IsiProfil["tugas"][number]; s: SusunanKini; }) {
    const semula = { jenis: "utama" as JenisTugas, jabatanId: utama?.jabatanId ?? "", divisi: utama?.divisi ?? [], area: utama?.area ?? "", atasanId: utama?.atasanId ?? "", pengarah: utama?.pengarah.map((p) => p.id) ?? [], mulai: "", selesai: "", alasan: "" }, [f, setF] = useState(semula), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const bagian = new Map(s.bagian.map((b) => [b.id, b.nama])), jabatan = s.jabatan.filter((j) => j.aktif || j.id === f.jabatanId), divisi = [...new Set([...s.divisi, ...f.divisi])], pengarah = s.orang.filter((o) => o.id !== k.id && o.id !== f.atasanId && !f.pengarah.includes(o.id));
    const kurang = !f.jabatanId ? "Pilih jabatannya" : !f.mulai ? "Isi tanggal mulainya" : f.jenis === "sementara" && !f.selesai ? "Isi tanggal selesainya" : !f.alasan.trim() ? "Isi alasannya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={utama ? "Pindah jabatan atau tambah tugas" : "Tetapkan jabatan"} description={utama ? `${k.nama}, sekarang ${utama.jabatan} sejak ${tanggalWita(utama.mulai)}.` : k.nama} confirmLabel="Simpan penugasan" confirmDisabled={kurang}
            onConfirm={async () => { const r = await tindak("tugas", { id, karyawanId: k.id, ...f, atasanId: f.atasanId || null, selesai: f.jenis === "utama" ? null : f.selesai || null }); onJadi(r.rangkaian ? "Penugasan tersimpan dan daftar pekerjaan pindah tugas sudah dibuat." : "Penugasan tersimpan."); }}>
            <Pilih label="Jenis penugasan" isi={daftarIsi(JENIS_TUGAS)} kosong="Pilih" help={f.jenis === "utama" ? utama ? "Menggantikan jabatan yang sekarang mulai tanggal yang diisi." : undefined : "Jabatan utamanya tetap."} nilai={f.jenis} onUbah={(v) => { if (v) ada({ jenis: v as JenisTugas, selesai: v === "utama" ? "" : f.selesai }); }} />
            <Isian><FormField label="Jabatan" required help={jabatan.length ? undefined : "Buat dulu bagian dan jabatannya di Susunan."}>{(a) => <select {...a} className="fi-input" value={f.jabatanId} onChange={(e) => ada({ jabatanId: e.target.value })}><option value="">Pilih</option>{s.bagian.filter((b) => jabatan.some((j) => j.bagianId === b.id)).map((b) => <optgroup key={b.id} label={bagian.get(b.id)}>{jabatan.filter((j) => j.bagianId === b.id).map((j) => <option key={j.id} value={j.id}>{j.nama}</option>)}</optgroup>)}</select>}</FormField>
                <PilihOrang label="Atasan" wajib={false} kosong="Tidak ada" help="Yang menyetujui cuti, izin, dan lemburnya." orang={s.orang} kecuali={k.id} nilai={f.atasanId} onUbah={(atasanId) => ada({ atasanId, pengarah: f.pengarah.filter((p) => p !== atasanId) })} />
                <Tanggal label="Mulai tanggal" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />{f.jenis !== "utama" && <Tanggal label="Sampai tanggal" wajib={f.jenis === "sementara"} dari={f.mulai || undefined} nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} />}<Tulis label="Area kerja" wajib={false} maks={120} nilai={f.area} onUbah={(area) => ada({ area })} /></Isian>
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Divisi yang ditangani</legend><div className="grid sm:grid-cols-2">{divisi.map((d) => <label key={d} className="fi-check"><input type="checkbox" checked={f.divisi.includes(d)} onChange={(e) => ada({ divisi: e.target.checked ? [...f.divisi, d] : f.divisi.filter((x) => x !== d) })} /> {d}</label>)}</div></fieldset>
            {f.pengarah.length < 6 && <PilihOrang label="Pemberi arahan selain atasan" wajib={false} kosong="Pilih untuk menambah" help="Boleh lebih dari satu. Tidak ikut menyetujui cuti." orang={pengarah} nilai="" onUbah={(x) => { if (x) ada({ pengarah: [...f.pengarah, x] }); }} />}
            {f.pengarah.length > 0 && <ul className="fi-chips" aria-label="Pemberi arahan">{f.pengarah.map((p) => { const nama = s.orang.find((o) => o.id === p)?.nama ?? utama?.pengarah.find((x) => x.id === p)?.nama ?? "Tidak dikenal"; return <li key={p} className="fi-chip">{nama}<button type="button" aria-label={`Hapus ${nama}`} onClick={() => ada({ pengarah: f.pengarah.filter((x) => x !== p) })}>Hapus</button></li>; })}</ul>}
            <IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />
        </DialogIsian>
    );
}
export function FormSelesaiTugas({ t, jaga, onTutup, onJadi }: Bentuk & { t: IsiProfil["tugas"][number] }) {
    const [f, setF] = useState({ selesai: t.selesai ?? "", alasan: "" });
    return <DialogIsian jaga={jaga} terisi={f.alasan !== "" || f.selesai !== (t.selesai ?? "")} open onClose={onTutup} title="Ubah tanggal selesai" description={`${JENIS_TUGAS[t.jenis]} ${t.jabatan}, mulai ${tanggalWita(t.mulai)}.`} confirmLabel="Simpan tanggal" confirmDisabled={!f.selesai ? "Isi tanggal selesainya" : !f.alasan.trim() ? "Isi alasannya" : undefined} onConfirm={async () => { await tindak("akhiriTugas", { id: t.id, ...f }); onJadi(`${JENIS_TUGAS[t.jenis]} ${t.jabatan} selesai ${tanggalWita(f.selesai)}.`); }}><Tanggal label="Hari terakhir" dari={t.mulai} nilai={f.selesai} onUbah={(selesai) => setF({ ...f, selesai })} /><IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} /></DialogIsian>;
}
export function FormPribadi({ k, pribadi, jaga, onTutup, onJadi }: Bentuk & { k: K; pribadi: Partial<Record<Pribadi, string>> }) {
    const semula = Object.fromEntries(Object.keys(PRIBADI).map((x) => [x, pribadi[x as Pribadi] ?? ""])) as Record<Pribadi, string>, [f, setF] = useState(semula);
    return <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title="Ubah data pribadi" description={k.nama} confirmLabel="Simpan data pribadi" confirmDisabled={beda(f, semula) ? undefined : "Belum ada yang berubah"} onConfirm={async () => { await tindak("pribadi", { id: k.id, pribadi: f, versi: k.versi }); onJadi("Data pribadi tersimpan."); }}><Isian><IsianPribadi nilai={f} onUbah={(x, v) => setF({ ...f, [x]: v })} /></Isian></DialogIsian>;
}
export function FormBerkas({ k, lama, jaga, onTutup, onJadi }: Bentuk & { k: K; /** Dokumen yang digantikan, mis. SIM yang diperpanjang. */ lama?: NonNullable<IsiProfil["berkas"]>[number] }) {
    const semula = { jenis: lama?.jenis ?? "", judul: lama?.judul ?? "", nomor: lama?.nomor ?? "", berlakuSampai: "" }, [f, setF] = useState(semula), [berkas, setBerkas] = useState<File | null>(null), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x } as typeof f);
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula) || berkas !== null} open onClose={onTutup} title={lama ? "Perbarui dokumen" : "Tambah dokumen"} description={lama ? `Menggantikan ${lama.judul}${lama.berlakuSampai ? `, berlaku sampai ${tanggalWita(lama.berlakuSampai)}` : ""}. Yang lama tetap tersimpan.` : k.nama} confirmLabel="Simpan dokumen" confirmDisabled={!f.jenis ? "Pilih jenis dokumennya" : !f.judul.trim() ? "Isi nama dokumennya" : undefined}
            onConfirm={async () => { await tindak("berkas", { id, karyawanId: k.id, ...f, berlakuSampai: f.berlakuSampai || null, ganti: lama?.id ?? null }, berkas); onJadi(`Dokumen ${f.judul.trim()} tersimpan.`); }}>
            <Isian><Pilih label="Jenis dokumen" isi={daftarIsi(JENIS_BERKAS)} nilai={f.jenis} onUbah={(jenis) => ada({ jenis: jenis as typeof f.jenis })} /><Tulis label="Nama dokumen" maks={160} nilai={f.judul} onUbah={(judul) => ada({ judul })} /><Tulis label="Nomor" wajib={false} nilai={f.nomor} onUbah={(nomor) => ada({ nomor })} /><Tanggal label="Berlaku sampai" wajib={false} help="Diingatkan sebelum tanggal ini." nilai={f.berlakuSampai} onUbah={(berlakuSampai) => ada({ berlakuSampai })} /></Isian>
            <IsianBerkas label="Berkasnya" berkas={berkas} onUbah={setBerkas} />
        </DialogIsian>
    );
}
export function FormCuti({ k, tahun, jaga, onTutup, onJadi }: Bentuk & { k: K; tahun: number }) {
    const [f, setF] = useState({ tahun: String(tahun), hari: "", alasan: "" }), [id] = useState(uuid), hari = bulat(f.hari);
    return <DialogIsian jaga={jaga} terisi={f.hari + f.alasan !== ""} open onClose={onTutup} title="Ubah jatah cuti" description={`${k.nama}. Dipakai untuk sisa tahun lalu yang boleh dibawa, atau membetulkan hitungan.`} confirmLabel="Simpan jatah" confirmDisabled={!hari ? "Isi jumlah harinya" : !f.alasan.trim() ? "Isi alasannya" : undefined} onConfirm={async () => { await tindak("cuti", { id, karyawanId: k.id, tahun: Number(f.tahun), hari, alasan: f.alasan }); onJadi(`Jatah cuti ${f.tahun} ${hari! > 0 ? "ditambah" : "dikurangi"} ${Math.abs(hari!)} hari.`); }}><Isian><Pilih label="Tahun" isi={[tahun - 1, tahun, tahun + 1].map((t) => [String(t), String(t)] as const)} nilai={f.tahun} onUbah={(t) => { if (t) setF({ ...f, tahun: t }); }} /><Tulis label="Jumlah hari" maks={4} help="Pakai tanda minus untuk mengurangi, misalnya -2." nilai={f.hari} onUbah={(h) => setF({ ...f, hari: h })} /></Isian><IsianPanjang label="Alasan" required maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} /></DialogIsian>;
}
export function FormPindahKode({ k, kode, orang, jaga, onTutup, onJadi }: Bentuk & { k: K; kode: string; orang: SusunanKini["orang"] }) {
    const [ke, setKe] = useState("");
    return <DialogIsian jaga={jaga} terisi={ke !== ""} open onClose={onTutup} title={`Pindahkan kode ${kode}?`} description={`Kode ini sekarang milik ${k.nama}. Data di Accurate tidak berubah.`} cancelLabel="Kembali" confirmLabel="Pindahkan kode" confirmDisabled={ke ? undefined : "Pilih pemilik yang benar"} onConfirm={async () => { await tindak("kode", { kode: [kode], karyawanId: ke, pindah: true }); onJadi(`Kode ${kode} dipindahkan ke ${orang.find((o) => o.id === ke)?.nama ?? "karyawan lain"}.`); }}><PilihOrang label="Pemilik yang benar" orang={orang} kecuali={k.id} nilai={ke} onUbah={setKe} /></DialogIsian>;
}
/** Tindakan yang hanya perlu alasan. */
export function FormAlasan({ judul, ket, tombol, label = "Alasan", jaga, onTutup, onKirim }: { judul: string; ket: string; tombol: string; label?: string; jaga: Jaga; onTutup: () => void; onKirim: (alasan: string) => Promise<void> }) {
    const [alasan, setAlasan] = useState("");
    return <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={judul} description={ket} cancelLabel="Kembali" tone="negative" confirmLabel={tombol} confirmDisabled={alasan.trim() ? undefined : "Isi alasannya"} onConfirm={() => onKirim(alasan.trim())}><IsianPanjang label={label} required maks={300} nilai={alasan} onUbah={setAlasan} /></DialogIsian>;
}
