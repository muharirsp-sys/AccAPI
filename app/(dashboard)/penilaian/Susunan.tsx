/*
 * Tujuan: Ukuran penilaian tiap jabatan (owner Q385, Q386, Q389, Q390): apa yang dinilai, dari mana angkanya, target, dan bobotnya, dengan usulan yang disahkan sebelum dipakai.
 * Caller: ./Penilaian. Dependensi: GET ?bagian=susunan, POST susunan|putusSusunan /api/penilaian, ../karyawan/Putus. Main Functions: Susunan (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { FormPutus, TombolPutus, type Hasil } from "@/app/(dashboard)/karyawan/Putus";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { ARAH, LINGKUP, MAKS_UKURAN, SUMBER, namaMasa, otomatis, uraiUkuran, type Arah, type LingkupUkuran, type Sumber, type Ukuran } from "@/lib/kinerja/aturan";
import { tanggalWita } from "@/lib/tampil";
import { angka, besar, tindak, usePenilaian, type IsiSusunan } from "./bersama";

type Jabatan = IsiSusunan["jabatan"][number];
type Versi = Jabatan["sah"][number];
const orang = (n: number) => (n ? `${angka(n)} orang` : "Belum ada orangnya");
export default function Susunan({ kabar, jaga }: { kabar: (t: string) => void; jaga: Jaga }) {
    const [load, ulang] = usePenilaian<IsiSusunan>({ bagian: "susunan" }), d = load.data, [cari, setCari] = useState(""), [di, setDi] = useState<{ j: Jabatan; hasil?: Hasil } | null>(null), q = cari.trim().toUpperCase();
    const rows = (d?.jabatan ?? []).filter((j) => !q || `${j.nama} ${j.bagian}`.toUpperCase().includes(q)), { tampil, lagi } = useSebagian(rows, q);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Ukuran tiap jabatan" />;
    const tutup = () => setDi(null), jadi = (t: string) => { setDi(null); kabar(t); ulang(); }, kosong = d.jabatan.filter((j) => j.orang > 0 && !j.sah.length).length;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Ukuran tiap jabatan" />
            {d.jabatan.length > 8 && <div style={{ maxWidth: 360 }}><FormField label="Cari jabatan">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>}
            <Section title="Ukuran tiap jabatan" subtitle={kosong ? `${angka(kosong)} jabatan yang ada orangnya belum punya ukuran` : undefined}>
                {!d.jabatan.length ? <EmptyState title="Belum ada jabatan" message="Buat bagian dan jabatannya dulu di menu Karyawan." action={<a className="fi-btn fi-btn--secondary" href="/karyawan?bagian=susunan">Buka susunan karyawan</a>} />
                    : !rows.length ? <EmptyState title="Tidak ada jabatan yang cocok" message="Ubah kata yang dicari." action={<Button onClick={() => setCari("")}>Tampilkan semua</Button>} />
                        : <ul style={POLOS}>{tampil.map((j) => <SatuJabatan key={j.id} j={j} d={d} onAtur={() => setDi({ j })} onPutus={(hasil) => setDi({ j, hasil })} />)}</ul>}
            </Section>
            {lagi}
            {di && !di.hasil && <FormSusunan j={di.j} materi={d.materi.filter((m) => !m.jabatan.length || m.jabatan.includes(di.j.id))} hariIni={d.hariIni} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
            {di?.hasil && di.j.usul && <FormPutus nama={`ukuran ${di.j.nama}`} hasil={di.hasil} sendiri={di.j.usul.olehId === d.hak.id} akibat={`Dipakai untuk penilaian ${di.j.nama} mulai ${namaMasa(di.j.usul.mulai.slice(0, 7))}. Penilaian yang sudah dibuat tidak berubah.`} jaga={jaga} jalan={(alasan) => tindak("putusSusunan", { id: di.j.usul!.id, putusan: di.hasil, alasan })} onTutup={tutup} onJadi={jadi} />}
        </div>
    );
}
function SatuJabatan({ j, d, onAtur, onPutus }: { j: Jabatan; d: IsiSusunan; onAtur: () => void; onPutus: (h: Hasil) => void }) {
    const bulan = d.hariIni.slice(0, 7), kini = j.sah.find((s) => s.mulai.slice(0, 7) <= bulan), nanti = j.sah.filter((s) => s.mulai.slice(0, 7) > bulan), lama = j.sah.filter((s) => s !== kini && !nanti.includes(s));
    return (
        <Baris judul={j.nama} ket={`${j.bagian}, ${orang(j.orang).toLowerCase()}`} lencana={j.usul ? <StatusBadge tone="info">Menunggu pengesahan</StatusBadge> : kini ? <StatusBadge tone="pos">Berlaku</StatusBadge> : nanti.length ? <StatusBadge tone="neu">Belum mulai</StatusBadge> : <StatusBadge tone={j.orang ? "warn" : "neu"}>Belum diatur</StatusBadge>}>
            {j.usul && <SatuVersi s={j.usul} judul={`Usulan mulai ${namaMasa(j.usul.mulai.slice(0, 7))}`} buka><TombolPutus nama={`ukuran ${j.nama}`} hak={d.hak} onPilih={onPutus} /></SatuVersi>}
            {j.ditolak && <SatuVersi s={j.ditolak} judul={`Usulan mulai ${namaMasa(j.ditolak.mulai.slice(0, 7))} ditolak`} buka />}
            {nanti.map((s) => <SatuVersi key={s.id} s={s} judul={`Berlaku mulai ${namaMasa(s.mulai.slice(0, 7))}`} />)}
            {kini && <SatuVersi s={kini} judul={`Berlaku sejak ${namaMasa(kini.mulai.slice(0, 7))}, ${kini.butir.length} ukuran`} />}
            {lama.map((s) => <SatuVersi key={s.id} s={s} judul={`Sebelumnya, mulai ${namaMasa(s.mulai.slice(0, 7))}`} />)}
            {d.hak.kelola && !j.usul && <span className="fi-btnrow fi-btnrow--teks"><Button variant={kini || nanti.length ? "tertiary" : "secondary"} aria-label={`${j.sah.length ? "Ganti" : "Atur"} ukuran ${j.nama}`} onClick={onAtur}>{j.sah.length ? "Ganti ukuran" : "Atur ukuran"}</Button></span>}
        </Baris>
    );
}
function SatuVersi({ s, judul, buka = false, children }: { s: Versi; judul: string; buka?: boolean; children?: React.ReactNode }) {
    return (
        <details open={buka}>
            <summary className="fi-summary">{judul}</summary>
            <ul className="fi-titik" style={{ margin: "4px 0 8px" }}>{s.butir.map((b) => <li key={b.id}><b>{b.nama}</b>, bobot {b.bobot}. Target {b.arah === "turun" ? "paling banyak " : ""}{besar(b.target, b.satuan)}. <span className="fi-muted">{LINGKUP[b.lingkup]}. {otomatis(b.sumber) ? SUMBER[b.sumber].catatan : "Diisi penilai beserta buktinya."}{b.ket && ` ${b.ket}`}</span></li>)}</ul>
            <Catatan>Diusulkan {s.olehNama}, {tanggalWita(s.pada)}.{s.alasan && ` Alasan: ${s.alasan}`}{s.putusNama && ` ${s.status === "tolak" ? "Ditolak" : "Disahkan"} ${s.putusNama}, ${tanggalWita(s.putusPada)}.`}{s.putusAlasan && ` ${s.status === "tolak" ? "Alasan menolak: " : ""}${s.putusAlasan}`}</Catatan>
            {children}
        </details>
    );
}
type IsiUkuran = { id: string; nama: string; lingkup: string; sumber: Sumber; arah: string; satuan: string; target: string; bobot: string; ket: string; materi?: string };
const baru = (): IsiUkuran => ({ id: uuid(), nama: "", lingkup: "pribadi", sumber: "isian", arah: "naik", satuan: "", target: "", bobot: "", ket: "" });
const dari = (b: Ukuran): IsiUkuran => ({ ...b, target: keIsian(b.target), bobot: String(b.bobot) });
const jadikan = (x: IsiUkuran): Ukuran => ({ ...x, lingkup: x.lingkup as LingkupUkuran, arah: x.arah as Arah, target: angkaIsian(x.target) ?? NaN, bobot: angkaIsian(x.bobot) ?? NaN });
const daftar = <K extends string>(o: Record<K, string>) => Object.entries(o) as [K, string][];
/** Bulan berjalan, bulan lalu, dan lima bulan ke depan. */
const bulanPilihan = (hariIni: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(Number(hariIni.slice(0, 4)), Number(hariIni.slice(5, 7)) - 2 + i, 1)).toISOString().slice(0, 7));
function FormSusunan({ j, materi, hariIni, jaga, onTutup, onJadi }: Bentuk & { j: Jabatan; materi: IsiSusunan["materi"]; hariIni: string }) {
    const [semula] = useState(() => ({ bulan: hariIni.slice(0, 7), alasan: "", butir: (j.ditolak ?? j.sah[0])?.butir.map(dari) ?? [baru()] })), [f, setF] = useState(semula), [id] = useState(uuid);
    const ganti = (i: number, x: Partial<IsiUkuran>) => setF({ ...f, butir: f.butir.map((b, n) => (n === i ? { ...b, ...x } : b)) }), periksa = uraiUkuran(f.butir.map(jadikan)), bobot = f.butir.reduce((n, b) => n + (angkaIsian(b.bobot) ?? 0), 0);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Ukuran ${j.nama}`} description="Dipakai sesudah disahkan. Angka yang diambil dari aplikasi tidak perlu diketik lagi." confirmLabel="Usulkan" confirmDisabled={typeof periksa === "string" ? periksa : j.sah.length && !f.alasan.trim() ? "Tulis alasan menggantinya" : undefined}
            onConfirm={async () => { await tindak("susunan", { id, jabatanId: j.id, bulan: f.bulan, butir: periksa, alasan: f.alasan }); onJadi(`Ukuran ${j.nama} menunggu pengesahan.`); }}>
            <Pilih label="Berlaku mulai" isi={bulanPilihan(hariIni).map((b) => [b, namaMasa(b)] as const)} nilai={f.bulan} onUbah={(bulan) => setF({ ...f, bulan })} />
            {f.butir.map((b, i) => <IsiSatu key={b.id} b={b} materi={materi} no={i + 1} onUbah={(x) => ganti(i, x)} onHapus={f.butir.length > 1 ? () => setF({ ...f, butir: f.butir.filter((_, n) => n !== i) }) : undefined} />)}
            <div className="fi-btnrow"><Button disabled={f.butir.length >= MAKS_UKURAN} disabledReason={`Paling banyak ${MAKS_UKURAN} ukuran`} onClick={() => setF({ ...f, butir: [...f.butir, baru()] })}>Tambah ukuran</Button><span role="status">Jumlah bobot {angka(bobot)} dari 100</span></div>
            {j.sah.length > 0 && <IsianPanjang label="Alasan mengganti" required maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />}
        </DialogIsian>
    );
}
function IsiSatu({ b, materi, no, onUbah, onHapus }: { b: IsiUkuran; materi: IsiSusunan["materi"]; no: number; onUbah: (x: Partial<IsiUkuran>) => void; onHapus?: () => void }) {
    const auto = otomatis(b.sumber), ganti = (s: string) => { const sumber = s as Sumber, ikut = !b.nama || Object.values(SUMBER).some((x) => x.nama === b.nama); onUbah({ sumber, ...(ikut ? { nama: otomatis(sumber) ? SUMBER[sumber].nama : "" } : {}), ...(otomatis(sumber) ? { arah: "naik", satuan: "%", target: auto && b.target ? b.target : "100" } : { satuan: "", target: "" }) }); };
    return (
        <fieldset style={{ border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 12 }}>
            <legend className="fi-label" style={{ padding: 0, float: "left", width: "100%" }}>Ukuran {no}</legend>
            <Pilih label="Asal angka" isi={(Object.keys(SUMBER) as Sumber[]).map((k) => [k, SUMBER[k].nama] as const)} nilai={b.sumber} onUbah={ganti} help={SUMBER[b.sumber].catatan} />
            <Tulis label="Nama ukuran" wajib maks={80} nilai={b.nama} onUbah={(nama) => onUbah({ nama })} />
            <Isian>
                <Pilih label="Hasil siapa" isi={daftar(LINGKUP)} nilai={b.lingkup} onUbah={(lingkup) => onUbah({ lingkup })} />
                {!auto && <Pilih label="Arah" isi={daftar(ARAH)} nilai={b.arah} onUbah={(arah) => onUbah({ arah })} />}
                <Tulis label={auto ? "Target (persen)" : "Target"} wajib mode="decimal" maks={16} nilai={b.target} onUbah={(target) => onUbah({ target })} />
                {!auto && <Tulis label="Satuan" maks={20} help="Misalnya %, Rp, atau faktur." nilai={b.satuan} onUbah={(satuan) => onUbah({ satuan })} />}
                <Tulis label="Bobot" wajib mode="numeric" maks={3} help="Jumlah semua bobot harus 100." nilai={b.bobot} onUbah={(x) => onUbah({ bobot: x })} />
            </Isian>
            <Tulis label="Penjelasan" maks={300} help="Karyawan membacanya, misalnya cara mencapai targetnya." nilai={b.ket} onUbah={(ket) => onUbah({ ket })} />
            {(materi.length > 0 || b.materi) && <Pilih label="Materi yang membantu" wajib={false} kosong="Tidak ada" isi={[...materi.map((m) => [m.kode, m.judul] as const), ...(b.materi && !materi.some((m) => m.kode === b.materi) ? [[b.materi, `${b.materi}, sudah tidak berlaku`] as const] : [])]} nilai={b.materi ?? ""} onUbah={(kode) => onUbah({ materi: kode })} />}
            {onHapus && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Hapus ukuran ${no}`} onClick={onHapus}>Hapus ukuran ini</Button></span>}
        </fieldset>
    );
}
