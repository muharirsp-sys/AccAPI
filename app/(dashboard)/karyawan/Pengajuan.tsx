/*
 * Tujuan: Pengajuan karyawan (owner Q356, Q368-Q371): daftar beserta dampaknya terhadap bagian yang ditinggalkan, keputusan atasan dan HRD, laporan hasil lembur, dan formulir mengajukan. Dipakai pemohon, atasan, dan HRD; tombol yang tampil mengikuti aturan yang sama dengan server.
 * Caller: ./Ajuan, ./Profil, ../saya. Dependensi: lib/hr/aturan (alurAjuan), ./bersama. Main Functions: DaftarAjuan, FormAjuan. Side Effects: HTTP lewat `kirim` milik pemanggil.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, StatusBadge, type Tone } from "@/components/fiori/core";
import { JENIS_AJUAN, LANGKAH_AJUAN, PRIBADI, SEBAB_LEMBUR, STATUS_AJUAN, alurAjuan, type JenisAjuan, type LangkahAjuan, type PihakAjuan, type Pribadi, type SebabLembur, type StatusAjuan } from "@/lib/hr/aturan";
import type { Ajuan, Dampak } from "@/lib/hr/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { Catatan, IsianBerkas, Pilih, PilihOrang, Tanggal, Tulis, daftarIsi, rentang, uuid, type Kirim } from "./bersama";

const NADA: Record<StatusAjuan, Tone> = { atasan: "warn", hrd: "warn", disetujui: "pos", dilaporkan: "warn", selesai: "pos", ditolak: "neg", batal: "neu" };
const KEJADIAN: Record<string, string> = { ajukan: "Diajukan", setuju_atasan: "Disetujui atasan", setuju_hrd: "Disetujui HRD", tolak: "Ditolak", batal: "Dibatalkan", lapor: "Hasil dilaporkan", terima: "Hasil diterima", kembalikan: "Hasil dikembalikan" };
type Lembur = { mulai: string; selesai: string; pekerjaan: string; sebab: SebabLembur; nyata?: { mulai: string; selesai: string; hasil: string } };
const jamTeks = (m: string, s: string) => `${m.replace(":", ".")} sampai ${s.replace(":", ".")}`;
function Isinya({ a }: { a: Ajuan }) {
    if (a.jenis === "lembur") { const l = a.isi as Lembur; return <><span>{rentang(a.dari, a.sampai)}, pukul {jamTeks(l.mulai, l.selesai)}. {l.pekerjaan}</span><Catatan>Sebab: {SEBAB_LEMBUR[l.sebab]}. {a.alasan}</Catatan>{l.nyata && <span>Kenyataannya pukul {jamTeks(l.nyata.mulai, l.nyata.selesai)}. {l.nyata.hasil}</span>}</>; }
    if (a.jenis === "data") { const p = Object.entries((a.isi.pribadi ?? {}) as Partial<Record<Pribadi, string | null>>); return <><span>{[...(typeof a.isi.noHp === "string" ? [`Nomor ponsel menjadi ${a.isi.noHp}`] : []), ...p.map(([k, v]) => `${PRIBADI[k as Pribadi]}${v === null ? " diubah" : ` menjadi ${v}`}`)].join(". ")}</span><Catatan>{a.alasan}</Catatan>{Boolean(a.isi.lampiranTertutup) && <Catatan>Lampirannya hanya bisa dibuka petugas yang boleh melihat data pribadi.</Catatan>}</>; }
    if (a.jenis === "surat") return <span>{a.alasan}</span>;
    return <><span>{rentang(a.dari, a.sampai)}, {a.hari} hari kerja. {a.alasan}</span>{a.pengganti && <Catatan>Usulan pengganti: {a.pengganti}</Catatan>}{Boolean(a.isi.tanpaJadwal) && <Catatan>Jadwal kerjanya belum ditetapkan, jadi hari kerjanya dihitung Senin sampai Sabtu tanpa hari libur.</Catatan>}</>;
}
function Dampaknya({ d }: { d: Dampak }) {
    const kurang = d.paling !== null && d.paling.sisa < d.minimal;
    return (
        <div className="fi-small grid gap-1">
            {d.paling && <span><b>{kurang ? "Kurang orang. " : ""}</b>{tanggalWita(d.paling.tanggal)}: tersisa {d.paling.sisa} dari {d.orang} {d.jabatan}{d.minimal ? `, paling sedikit harus ${d.minimal}` : ""}.</span>}
            {d.bersamaan.length > 0 && <span>Bersamaan dengan {d.bersamaan.map((b) => `${b.nama} (${rentang(b.dari, b.sampai)}${b.menunggu ? ", belum disetujui" : ""})`).join(", ")}.</span>}
            {d.calon.length > 0 && <span>Bisa menggantikan: {d.calon.join(", ")}.</span>}
        </div>
    );
}
const TOMBOL: Record<LangkahAjuan, string> = { setuju_atasan: "Setujui", setuju_hrd: "Setujui", tolak: "Tolak", batal: "Batalkan pengajuan", lapor: "Laporkan hasil", terima: "Terima hasilnya", kembalikan: "Kembalikan" };
const namaTombol = (l: LangkahAjuan, a: Ajuan, p: PihakAjuan) => (l === "setuju_atasan" && !p.atasan ? "Setujui mewakili atasan" : l === "setuju_hrd" && a.jenis === "data" ? "Setujui dan ubah datanya" : TOMBOL[l]);
/** Lampiran bisa berisi keterangan kesehatan, jadi tautannya hanya untuk pemohon dan HRD. */
export function DaftarAjuan({ rows, pihak, dampak, hariIni, jaga, kirim, onSelesai, bernama = true }: { rows: readonly Ajuan[]; pihak: (a: Ajuan) => PihakAjuan; dampak?: Record<string, Dampak>; hariIni: string; jaga: Jaga; kirim: Kirim; onSelesai: (teks: string) => void; bernama?: boolean }) {
    const [di, setDi] = useState<{ a: Ajuan; l: LangkahAjuan } | null>(null), [buka, setBuka] = useState("");
    return (
        <>
            <ul style={POLOS}>{rows.map((a) => {
                const p = pihak(a), langkah = (Object.keys(LANGKAH_AJUAN) as LangkahAjuan[]).filter((l) => alurAjuan(a, l, p, hariIni, "x") === null && !(l === "lapor" && a.dari! > hariIni)), judul = bernama ? `${a.nama}, ${JENIS_AJUAN[a.jenis].toLowerCase()}` : JENIS_AJUAN[a.jenis];
                return (
                    <Baris key={a.id} judul={judul} ket={`${a.nomor}, diajukan ${waktuWita(a.dibuatPada)} WITA${a.atasan && a.status === "atasan" ? `, menunggu ${a.atasan}` : ""}`} lencana={<StatusBadge tone={NADA[a.status]}>{STATUS_AJUAN[a.status]}</StatusBadge>}>
                        <div className="grid gap-1" style={{ overflowWrap: "anywhere" }}><Isinya a={a} /></div>
                        {dampak?.[a.id] && <Dampaknya d={dampak[a.id]} />}
                        <span className="fi-btnrow fi-btnrow--teks">
                            {langkah.map((l) => <Button key={l} variant={l === "tolak" || l === "batal" || l === "kembalikan" ? "tertiary" : "secondary"} aria-label={`${namaTombol(l, a, p)}, ${a.nomor}`} onClick={() => setDi({ a, l })}>{namaTombol(l, a, p)}</Button>)}
                            {a.lampiran && (p.pemohon || p.hrd) && <a className="fi-btn fi-btn--tertiary" href={`/api/karyawan/berkas/${a.id}?lampiran=1`} target="_blank" rel="noreferrer">Buka lampiran</a>}
                            {a.kejadian.length > 1 && <Button variant="tertiary" aria-expanded={buka === a.id} onClick={() => setBuka(buka === a.id ? "" : a.id)}>{buka === a.id ? "Tutup urutannya" : "Lihat urutannya"}</Button>}
                        </span>
                        {buka === a.id && <ul className="fi-small" style={{ listStyle: "none", margin: 0, padding: 0 }}>{a.kejadian.map((e, i) => <li key={i}>{waktuWita(e.pada)} WITA: {KEJADIAN[e.langkah] ?? e.langkah} oleh {e.oleh}{e.langkah !== "ajukan" && e.catatan ? `. ${e.catatan}` : ""}</li>)}</ul>}
                    </Baris>
                );
            })}</ul>
            {di && <Putus key={`${di.a.id}${di.l}`} {...di} p={pihak(di.a)} hariIni={hariIni} jaga={jaga} kirim={kirim} onTutup={() => setDi(null)} onJadi={(x) => { setDi(null); onSelesai(x); }} />}
        </>
    );
}
const JADI: Record<LangkahAjuan, string> = { setuju_atasan: "disetujui dan diteruskan ke HRD", setuju_hrd: "disetujui", tolak: "ditolak", batal: "dibatalkan", lapor: "dilaporkan hasilnya", terima: "selesai", kembalikan: "dikembalikan untuk dilaporkan ulang" };
function Putus({ a, l, p, hariIni, jaga, kirim, onTutup, onJadi }: { a: Ajuan; l: LangkahAjuan; p: PihakAjuan; hariIni: string; jaga: Jaga; kirim: Kirim; onTutup: () => void; onJadi: (teks: string) => void }) {
    const awal = l === "lapor" ? { mulai: String(a.isi.mulai), selesai: String(a.isi.selesai), hasil: "" } : { mulai: "", selesai: "", hasil: "" }, [catatan, setCatatan] = useState(""), [f, setF] = useState(awal), wajib = alurAjuan(a, l, p, hariIni, ""), jawab = catatan.trim(), nama = namaTombol(l, a, p);
    return (
        <DialogIsian jaga={jaga} terisi={catatan !== "" || JSON.stringify(f) !== JSON.stringify(awal)} open onClose={onTutup} title={`${nama}?`} description={`${a.nama}, ${JENIS_AJUAN[a.jenis].toLowerCase()} ${a.dari ? rentang(a.dari, a.sampai) : ""} (${a.nomor}).`} cancelLabel="Kembali" tone={l === "tolak" || l === "batal" ? "negative" : "primary"} confirmLabel={nama}
            confirmDisabled={wajib && !jawab ? wajib : l === "lapor" && (!f.mulai || !f.selesai || !f.hasil.trim()) ? "Isi jam sebenarnya dan hasilnya" : undefined}
            onConfirm={async () => { await kirim("putus", { id: a.id, langkah: l, catatan: jawab, ...(l === "lapor" ? f : {}) }); onJadi(`${JENIS_AJUAN[a.jenis]} ${a.nomor} ${JADI[l]}.`); }}>
            {l === "lapor" && <><Isian><Tulis label="Mulai sebenarnya" tipe="time" nilai={f.mulai} onUbah={(mulai) => setF({ ...f, mulai })} /><Tulis label="Selesai sebenarnya" tipe="time" nilai={f.selesai} onUbah={(selesai) => setF({ ...f, selesai })} /></Isian><IsianPanjang label="Hasil pekerjaannya" required nilai={f.hasil} onUbah={(hasil) => setF({ ...f, hasil })} /></>}
            <IsianPanjang label={wajib ? "Alasan" : "Catatan"} required={Boolean(wajib)} nilai={catatan} onUbah={setCatatan} />
        </DialogIsian>
    );
}

export type DataLama = { noHp: string; pribadi: Partial<Record<Pribadi, string>> };
/** `untuk` = HRD mengajukan bagi karyawan yang tidak punya akun atau sedang tidak bisa mengajukan sendiri. `lama` = data pemohon sekarang, untuk mengusulkan perubahannya. */
export function FormAjuan({ jenisAwal = "", hariIni, rekan, untuk, lama, jaga, kirim, onTutup, onJadi }: { jenisAwal?: JenisAjuan | ""; hariIni: string; rekan: readonly { id: string; nama: string }[]; untuk?: readonly { id: string; nama: string; jabatan?: string }[]; lama?: DataLama; jaga: Jaga; kirim: Kirim; onTutup: () => void; onJadi: (teks: string) => void }) {
    const semula = { karyawanId: "", jenis: jenisAwal as JenisAjuan | "", dari: "", sampai: "", alasan: "", penggantiId: "", mulai: "", selesai: "", pekerjaan: "", sebab: "", noHp: lama?.noHp ?? "", ...(Object.fromEntries(Object.keys(PRIBADI).map((k) => [k, lama?.pribadi[k as Pribadi] ?? ""])) as Record<Pribadi, string>) };
    const [f, setF] = useState(semula), [berkas, setBerkas] = useState<File | null>(null), [id] = useState(uuid), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), j = f.jenis, tidakMasuk = j === "cuti" || j === "izin" || j === "sakit", beda = (Object.keys(PRIBADI) as Pribadi[]).filter((k) => f[k].trim() && f[k].trim() !== semula[k]);
    const jenis = daftarIsi(JENIS_AJUAN).filter(([k]) => k !== "data" || lama);
    const kurang = untuk && !f.karyawanId ? "Pilih karyawannya" : !j ? "Pilih yang diajukan" : tidakMasuk && !f.dari ? "Isi tanggalnya" : tidakMasuk && f.sampai && f.sampai < f.dari ? "Tanggal selesai sebelum tanggal mulai" : j === "lembur" && (!f.dari || !f.mulai || !f.selesai || !f.pekerjaan.trim() || !f.sebab) ? "Isi tanggal, jam, pekerjaan, dan sebabnya" : j === "data" && !beda.length && f.noHp.trim() === semula.noHp ? "Ubah data yang salah" : !f.alasan.trim() ? "Isi alasannya" : undefined;
    async function simpan() {
        const isi = { id, jenis: j, alasan: f.alasan.trim(), ...(untuk ? { karyawanId: f.karyawanId } : {}), ...(tidakMasuk ? { dari: f.dari, sampai: f.sampai || f.dari, penggantiId: f.penggantiId || null } : j === "lembur" ? { dari: f.dari, mulai: f.mulai, selesai: f.selesai, pekerjaan: f.pekerjaan, sebab: f.sebab } : j === "data" ? { noHp: f.noHp.trim(), pribadi: Object.fromEntries(beda.map((k) => [k, f[k].trim()])) } : {}) };
        const r = await kirim("ajukan", isi, tidakMasuk || j === "data" ? berkas : null);
        onJadi(`${JENIS_AJUAN[j as JenisAjuan]} diajukan dengan nomor ${String(r.nomor)}. ${r.status === "atasan" ? `Menunggu persetujuan ${String(r.atasan) || "atasan"}.` : "Menunggu persetujuan HRD."}`);
    }
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula) || berkas !== null} open onClose={onTutup} title={jenisAwal === "data" ? "Ajukan perubahan data" : jenisAwal === "surat" ? "Minta surat" : "Buat pengajuan"} confirmLabel="Kirim pengajuan" confirmDisabled={kurang} onConfirm={simpan}>
            {untuk && <PilihOrang label="Karyawan" orang={untuk} nilai={f.karyawanId} onUbah={(karyawanId) => ada({ karyawanId, penggantiId: "" })} help="Untuk yang tidak punya akun, atau sedang tidak bisa mengajukan sendiri." />}
            {!jenisAwal && <Pilih label="Yang diajukan" isi={jenis} nilai={f.jenis} onUbah={(v) => ada({ jenis: v as JenisAjuan | "" })} />}
            {tidakMasuk && <Isian><Tanggal label="Mulai tanggal" dari={j === "cuti" ? hariIni : undefined} nilai={f.dari} onUbah={(dari) => ada({ dari })} /><Tanggal label="Sampai tanggal" wajib={false} dari={f.dari || undefined} nilai={f.sampai} onUbah={(sampai) => ada({ sampai })} help="Kosongkan bila hanya satu hari." /></Isian>}
            {j === "lembur" && <><Isian><Tanggal label="Tanggal lembur" nilai={f.dari} onUbah={(dari) => ada({ dari })} /><Pilih label="Sebabnya" isi={daftarIsi(SEBAB_LEMBUR)} nilai={f.sebab} onUbah={(sebab) => ada({ sebab })} /><Tulis label="Mulai pukul" tipe="time" nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /><Tulis label="Perkiraan selesai" tipe="time" nilai={f.selesai} onUbah={(selesai) => ada({ selesai })} /></Isian><IsianPanjang label="Pekerjaan yang diselesaikan" required maks={300} nilai={f.pekerjaan} onUbah={(pekerjaan) => ada({ pekerjaan })} /></>}
            {j === "data" && <Isian><Tulis label="Nomor ponsel" wajib={false} mode="tel" maks={30} nilai={f.noHp} onUbah={(noHp) => ada({ noHp })} /><IsianPribadi nilai={f} onUbah={(k, v) => ada({ [k]: v })} /></Isian>}
            {j && <IsianPanjang label={j === "surat" ? "Surat apa dan untuk keperluan apa" : "Alasan"} required nilai={f.alasan} onUbah={(alasan) => ada({ alasan })} />}
            {tidakMasuk && rekan.length > 0 && <PilihOrang label="Usulan pengganti" wajib={false} kosong="Tidak ada" orang={rekan} kecuali={f.karyawanId} nilai={f.penggantiId} onUbah={(penggantiId) => ada({ penggantiId })} />}
            {(tidakMasuk || j === "data") && <IsianBerkas label={j === "sakit" ? "Surat dokter, bila ada" : "Dokumen pendukung, bila ada"} berkas={berkas} onUbah={setBerkas} />}
        </DialogIsian>
    );
}
export const IsianPribadi = ({ nilai, onUbah }: { nilai: Record<Pribadi, string>; onUbah: (k: Pribadi, v: string) => void }) => (Object.keys(PRIBADI) as Pribadi[]).map((k) => k === "lahir_tanggal" ? <Tanggal key={k} label={PRIBADI[k]} wajib={false} nilai={nilai[k]} onUbah={(v) => onUbah(k, v)} /> : <Tulis key={k} label={PRIBADI[k]} wajib={false} maks={300} mode={k === "ktp" ? "numeric" : undefined} nilai={nilai[k]} onUbah={(v) => onUbah(k, v)} />);
