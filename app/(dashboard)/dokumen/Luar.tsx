/*
 * Tujuan: Persetujuan dan tanda tangan sebuah dokumen (owner Q801), dan tautannya untuk pihak luar (Q743): membuat, melihat siapa yang membuka, dan mencabut. Tautan dan kodenya hanya tampil sekali.
 * Caller: ./Rinci. Dependensi: POST bagikan|cabutTautan|setujui /api/dokumen, lib/dokumen/aturan. Main Functions: Persetujuan, Tautan. Side Effects: HTTP, papan klip.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { BATAS_TAUTAN, KEADAAN_TAUTAN, LAMA_TAUTAN, PERNYATAAN, bisaDitampilkan, tolakBagikan } from "@/lib/dokumen/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { tindak, type D, type IsiRinci } from "./bersama";

type Luar = IsiRinci["luar"];
type Isi = Omit<Bentuk, "onTutup"> & { d: D };
const Kotak = ({ label, nilai, onUbah }: { label: string; nilai: boolean; onUbah: (v: boolean) => void }) => <label className="fi-check"><input type="checkbox" checked={nilai} onChange={(e) => onUbah(e.target.checked)} /> {label}</label>;

export function Persetujuan({ d, luar, jaga, onJadi }: Isi & { luar: Luar }) {
    const [buka, setBuka] = useState(false), sudah = luar.setuju.some((s) => s.saya), bisa = Boolean(d.berkasId) && (d.status === "berlaku" || d.status === "diterima") && !sudah, kosong = !luar.setuju.length && !d.tanda;
    return (
        <Section title="Persetujuan dan tanda tangan" actions={bisa ? <Button onClick={() => setBuka(true)}>Setujui dengan sandi</Button> : undefined}>
            {kosong && <div className="fi-sect-in"><Catatan>Belum ada yang menyetujui. PDF yang ditandatangani di layanan sertifikat elektronik dikenali sendiri saat dilampirkan.</Catatan></div>}
            <ul style={POLOS}>
                {d.tanda?.rows.map((t, i) => <Baris key={`t${i}`} judul={t.nama} ket={`Tanda tangan di dalam PDF${t.pada ? `, ${waktuWita(t.pada)} WITA` : ""}. Menurut sertifikatnya, diterbitkan ${t.penerbit} dan berlaku ${tanggalWita(t.dari)} sampai ${tanggalWita(t.sampai)}`} lencana={<StatusBadge tone={!t.utuh ? "neg" : t.akhir ? "neu" : "warn"}>{!t.utuh ? "Isi berubah atau tidak cocok" : t.akhir ? "Isi masih sama" : "Ada tambahan sesudahnya"}</StatusBadge>} />)}
                {luar.setuju.map((s) => <Baris key={s.id} judul={s.jabatan ? `${s.nama}, ${s.jabatan}` : s.nama} ket={`${s.luar ? `Menyetujui lewat tautan untuk ${s.penerima}` : "Menyetujui dengan sandi akunnya"}, ${waktuWita(s.pada)} WITA`} lencana={s.cocok ? <StatusBadge tone="pos">Setuju</StatusBadge> : <StatusBadge tone="warn">Untuk berkas sebelumnya</StatusBadge>} />)}
            </ul>
            {d.tanda && <div className="fi-sect-in"><Catatan>Nama dan penerbitnya tertulis di sertifikat itu sendiri dan belum dipastikan asli. Cocokkan di layanan pemeriksa tanda tangan milik Komdigi sebelum dipakai.{d.tanda.rows.some((t) => t.utuh && !t.akhir) ? " Tambahan sesudah tanda tangan bisa berupa tanda tangan berikutnya, bisa juga isi yang diubah. Bandingkan dengan berkas yang ditandatangani." : ""}</Catatan></div>}
            {buka && <FormSetuju d={d} jaga={jaga} onTutup={() => setBuka(false)} onJadi={(t) => { setBuka(false); onJadi(t); }} />}
        </Section>
    );
}
function FormSetuju({ d, jaga, onTutup, onJadi }: Bentuk & { d: D }) {
    const [jabatan, setJabatan] = useState(""), [sandi, setSandi] = useState("");
    return (
        <DialogIsian jaga={jaga} terisi={jabatan !== "" || sandi !== ""} open onClose={onTutup} title={`Setujui ${d.nomor}${d.versi > 1 ? ` versi ${d.versi}` : ""}?`} description={`${PERNYATAAN} Persetujuan ini tidak bisa ditarik.`} cancelLabel="Kembali" confirmLabel="Setujui" confirmDisabled={sandi ? undefined : "Isi sandi akun Anda"} onConfirm={async () => { await tindak("setujui", { dokumenId: d.id, berkasId: d.berkasId, jabatan, sandi }); onJadi("Persetujuan Anda tercatat."); }}>
            <Tulis label="Jabatan" wajib={false} nilai={jabatan} onUbah={setJabatan} />
            <FormField label="Sandi akun Anda" required help="Diminta lagi supaya orang lain tidak bisa menyetujui atas nama Anda.">{(a) => <input {...a} type="password" autoComplete="current-password" maxLength={200} className="fi-input" value={sandi} onChange={(e) => setSandi(e.target.value)} />}</FormField>
        </DialogIsian>
    );
}

type Jadi = { penerima: string; tautan: string; kode: string; sampai: string };
export function Tautan({ d, luar, bagikan, jaga, onJadi }: Isi & { luar: Luar; bagikan: boolean }) {
    const [buka, setBuka] = useState(false), [cabut, setCabut] = useState<{ id: string; penerima: string } | null>(null), [jadi, setJadi] = useState<Jadi | null>(null), tolak = tolakBagikan(d);
    if (!luar.tautan) return null;
    return (
        <Section title="Dibagikan ke pihak luar" actions={bagikan ? <Button onClick={() => setBuka(true)} disabled={tolak !== null} disabledReason={tolak ?? undefined}>Bagikan</Button> : undefined}>
            {jadi && <div className="fi-sect-in"><HasilTautan j={jadi} /></div>}
            {!luar.tautan.length && <div className="fi-sect-in"><Catatan>Belum pernah dibagikan.</Catatan></div>}
            <ul style={POLOS}>{luar.tautan.map((t) => (
                <Baris key={t.id} judul={t.kontak ? `${t.penerima}, ${t.kontak}` : t.penerima} ket={`Dibagikan ${t.oleh}, ${waktuWita(t.pada)} WITA. Bisa dibuka sampai ${waktuWita(t.sampai)} WITA${t.unduh ? ", boleh diunduh" : ""}${t.minta ? ", diminta menyetujui" : ""}`} lencana={<StatusBadge tone={t.keadaan === "aktif" ? "pos" : t.keadaan === "kunci" ? "neg" : "neu"}>{KEADAAN_TAUTAN[t.keadaan]}</StatusBadge>}>
                    <Catatan>{t.dibuka ? `Dibuka ${t.dibuka} kali, terakhir ${waktuWita(t.terakhir)} WITA${t.diunduh ? `. Diunduh ${t.diunduh} kali` : ""}` : "Belum dibuka"}{t.salah > 0 && t.keadaan === "aktif" ? `. Kode salah ${t.salah} kali` : ""}{t.cabutKet ? `. Dicabut: ${t.cabutKet}` : ""}</Catatan>
                    {(t.keadaan === "aktif" || t.keadaan === "kunci") && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Cabut tautan untuk ${t.penerima}`} onClick={() => setCabut(t)}>Cabut tautan</Button></span>}
                </Baris>))}</ul>
            {buka && <FormBagikan d={d} jaga={jaga} onTutup={() => setBuka(false)} onHasil={(j) => { setBuka(false); setJadi(j); onJadi(`Tautan untuk ${j.penerima} sudah jadi.`); }} />}
            {cabut && <FormCabut t={cabut} jaga={jaga} onTutup={() => setCabut(null)} onJadi={(x) => { setCabut(null); setJadi(null); onJadi(x); }} />}
        </Section>
    );
}
function HasilTautan({ j }: { j: Jadi }) {
    const [kabar, setKabar] = useState(""), salin = (apa: string, t: string) => navigator.clipboard.writeText(t).then(() => setKabar(`${apa} disalin.`), () => setKabar("Belum bisa disalin. Tekan lama teksnya lalu salin."));
    return (
        <MessageStrip tone="warn" title={`Salin sekarang. Tautan dan kode untuk ${j.penerima} hanya tampil sekali.`}>
            <div className="grid gap-3" style={{ paddingTop: 8 }}>
                <FormField label="Tautan">{(a) => <input {...a} readOnly className="fi-input" value={j.tautan} onFocus={(e) => e.target.select()} />}</FormField>
                <FormField label="Kode buka">{(a) => <input {...a} readOnly className="fi-input fi-tnum" value={j.kode} onFocus={(e) => e.target.select()} />}</FormField>
                <span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => void salin("Tautan", j.tautan)}>Salin tautan</Button><Button onClick={() => void salin("Kode", j.kode)}>Salin kode</Button></span>
                <span role="status">{kabar || "Kirim kodenya lewat jalan lain, misalnya telepon, supaya tautan yang salah kirim tidak bisa dibuka."}</span>
            </div>
        </MessageStrip>
    );
}
function FormBagikan({ d, jaga, onTutup, onHasil }: Omit<Bentuk, "onJadi"> & { d: D; onHasil: (j: Jadi) => void }) {
    const tampil = bisaDitampilkan(d.berkasTipe ?? ""), [id] = useState(uuid), [f, setF] = useState({ penerima: "", kontak: "", hari: "7", unduh: !tampil, minta: false }), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={f.penerima !== "" || f.kontak !== ""} open onClose={onTutup} title={`Bagikan ${d.nomor}`} description="Penerima membukanya tanpa akun, memakai tautan dan kode 6 angka. Pastikan isinya memang boleh keluar." confirmLabel="Buat tautan" confirmDisabled={!f.penerima.trim() ? "Isi nama penerimanya" : !tampil && !f.unduh ? "Word dan Excel hanya bisa diunduh" : undefined}
            onConfirm={async () => { const r = await tindak("bagikan", { ...f, id, dokumenId: d.id, hari: Number(f.hari) }); onHasil({ penerima: f.penerima.trim(), tautan: `${window.location.origin}/berbagi#${String(r.token)}`, kode: String(r.kodeBuka), sampai: String(r.sampai) }); }}>
            <Tulis label="Penerima" maks={120} help="Nama orang atau perusahaannya. Tercetak samar di setiap halaman." nilai={f.penerima} onUbah={(penerima) => ada({ penerima })} />
            <Isian><Tulis label="Telepon atau email" wajib={false} maks={120} nilai={f.kontak} onUbah={(kontak) => ada({ kontak })} /><Pilih label="Bisa dibuka selama" kosong="" isi={LAMA_TAUTAN.map((n) => [String(n), `${n} hari`] as const)} nilai={f.hari} onUbah={(hari) => ada({ hari })} /></Isian>
            <Kotak label="Boleh mengunduh berkas aslinya" nilai={f.unduh} onUbah={(unduh) => ada({ unduh })} />
            <Kotak label="Minta penerima menyetujui isinya" nilai={f.minta} onUbah={(minta) => ada({ minta })} />
            <Catatan>{tampil ? "Tanpa izin unduh, isinya tampil sebagai gambar. Penerima tetap bisa memotret layarnya. " : "Word dan Excel tidak bisa ditampilkan, jadi harus boleh diunduh. "}Kode salah {BATAS_TAUTAN.salah} kali menutup tautannya.</Catatan>
        </DialogIsian>
    );
}
function FormCabut({ t, jaga, onTutup, onJadi }: Bentuk & { t: { id: string; penerima: string } }) {
    const [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`Cabut tautan untuk ${t.penerima}?`} description="Tautannya langsung tidak bisa dibuka. Berkas yang sudah diunduh penerimanya tidak ikut terhapus." cancelLabel="Kembali" tone="negative" confirmLabel="Cabut" confirmDisabled={ket.trim() ? undefined : "Tulis alasannya"} onConfirm={async () => { await tindak("cabutTautan", { id: t.id, ket }); onJadi(`Tautan untuk ${t.penerima} dicabut.`); }}><IsianPanjang label="Alasan" required maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
