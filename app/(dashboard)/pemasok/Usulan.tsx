/*
 * Tujuan: Usulan yang menunggu diperiksa orang lain (owner Q480-Q482): pemasok baru, rekening, dan penggabungan; juga pasangan pemasok yang mungkin sama dan barang yang selalu dari satu pemasok (Q489).
 * Caller: ./Pemasok, ./Rinci (SatuUsul, PutusUsul). Dependensi: GET ?bagian=daftar, POST putus|gabung|beda /api/pemasok. Main Functions: Usulan (default), Sama, SatuUsul, PutusUsul. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { angka } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { JENIS_USUL, STATUS_USUL, type LangkahUsul, type StatusUsul } from "@/lib/pemasok/aturan";
import { waktuWita } from "@/lib/tampil";
import { berkasDokumen, isiUsul, tindak, useDaftar, type Dasar, type Hak, type IsiDaftar, type Usul } from "./bersama";

const NADA: Record<StatusUsul, Tone> = { menunggu: "warn", sah: "pos", ditolak: "neg", batal: "neu" };
/** `onBuka` hanya dari daftar usulan; di halaman pemasoknya tidak perlu. `asal` = usulan milik pemasok yang sudah digabung ke halaman ini. */
export function SatuUsul({ u, hak, asal, onPutus, onBuka }: { u: Usul; hak: Hak; asal?: boolean; onPutus: (l: LangkahUsul) => void; onBuka?: () => void }) {
    const milik = u.pihak.includes(hak.id), tunggu = u.status === "menunggu", bukti = u.berkasId && (hak.kelola || hak.sahkan);
    return (
        <Baris judul={onBuka ? `${u.kode} ${u.nama}` : `${JENIS_USUL[u.jenis]}${asal ? ` ${u.kode} ${u.nama}` : ""}`} ket={`Diusulkan ${u.oleh}, ${waktuWita(u.pada)} WITA`} lencana={<StatusBadge tone={NADA[u.status]}>{STATUS_USUL[u.status]}</StatusBadge>}>
            <span style={{ overflowWrap: "anywhere" }}>{isiUsul(u)}</span>
            <Catatan>Alasan: {u.alasan}</Catatan>
            {u.isi.rekening?.pastikan && <Catatan>Dipastikan lewat: {u.isi.rekening.pastikan}</Catatan>}
            {u.putus && <Catatan>{STATUS_USUL[u.status]} oleh {u.putus}, {waktuWita(u.putusPada)} WITA{u.putusKet && `: ${u.putusKet}`}</Catatan>}
            {tunggu && milik && <Catatan>Menunggu diperiksa orang lain.</Catatan>}
            {(bukti || onBuka || (tunggu && (hak.kelola || hak.sahkan))) && <span className="fi-btnrow fi-btnrow--teks">
                {tunggu && hak.sahkan && !milik && <><Button aria-label={`Sahkan ${u.kode} ${JENIS_USUL[u.jenis].toLowerCase()}`} onClick={() => onPutus("sah")}>Sahkan</Button><Button variant="tertiary" aria-label={`Tolak ${u.kode} ${JENIS_USUL[u.jenis].toLowerCase()}`} onClick={() => onPutus("ditolak")}>Tolak</Button></>}
                {bukti && <a className="fi-btn fi-btn--tertiary" href={berkasDokumen(u.berkasId!)} target="_blank" rel="noreferrer" aria-label={`Lihat bukti rekening ${u.kode}`}>Lihat bukti</a>}
                {onBuka && <Button variant="tertiary" aria-label={`Buka pemasok ${u.kode}`} onClick={onBuka}>Buka pemasok</Button>}
                {tunggu && (milik || hak.kelola) && <Button variant="tertiary" aria-label={`Batalkan usulan ${u.kode} ${JENIS_USUL[u.jenis].toLowerCase()}`} onClick={() => onPutus("batal")}>Batalkan</Button>}
            </span>}
        </Baris>
    );
}
const TANYA: Record<LangkahUsul, { tombol: string; jadi: string }> = { sah: { tombol: "Sahkan", jadi: "disahkan" }, ditolak: { tombol: "Tolak", jadi: "ditolak" }, batal: { tombol: "Batalkan usulan", jadi: "dibatalkan" } };
export function PutusUsul({ u, langkah, jaga, onTutup, onJadi }: Bentuk & { u: Usul; langkah: LangkahUsul }) {
    const [ket, setKet] = useState(""), kurang = u.isi.periksa?.kurang ?? [], perlu = langkah !== "sah" || kurang.length > 0, x = TANYA[langkah];
    return (
        <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={`${x.tombol}: ${JENIS_USUL[u.jenis].toLowerCase()} ${u.kode}?`} cancelLabel="Kembali" tone={langkah === "sah" ? "primary" : "negative"} confirmLabel={x.tombol} confirmDisabled={perlu && !ket.trim() ? "Tulis alasannya" : undefined}
            description={langkah !== "sah" ? u.jenis === "periksa" ? "Pemasok ini tidak akan bisa dipilih untuk pembelian." : undefined : u.jenis === "rekening" ? "Pastikan nomornya sama dengan bukti, dan sudah ditanyakan ke pemasok lewat kontak lama. Rekening pembayaran di SPPD dan Accurate tidak ikut berubah." : u.jenis === "gabung" ? "Riwayat keduanya menjadi satu. Penggabungan tidak bisa dibatalkan." : undefined}
            onConfirm={async () => { await tindak("putus", { id: u.id, langkah, ket }); onJadi(`${JENIS_USUL[u.jenis]} ${u.kode} ${x.jadi}.`); }}>
            <span style={{ overflowWrap: "anywhere" }}>{isiUsul(u)}</span>
            <IsianPanjang label={langkah !== "sah" ? "Alasan" : kurang.length ? "Kenapa tetap disahkan walau belum lengkap" : "Catatan"} required={perlu} nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
export default function Usulan({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useDaftar(), d = load.data, [di, setDi] = useState<{ u: Usul; langkah: LangkahUsul } | null>(null);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Usulan" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Usulan" />
            <Section title="Menunggu diperiksa" subtitle={d.usul.length ? `${angka(d.usul.length)} usulan` : undefined}>{d.usul.length ? <ul style={POLOS}>{d.usul.map((u) => <SatuUsul key={u.id} u={u} hak={d.hak} onPutus={(langkah) => setDi({ u, langkah })} onBuka={() => buka({ bagian: "daftar", id: u.pemasokId })} />)}</ul> : <EmptyState title="Tidak ada yang menunggu" message="Pemasok baru, perubahan rekening, dan penggabungan tampil di sini sampai diperiksa orang lain." />}</Section>
            {di && <PutusUsul {...di} jaga={jaga} onTutup={() => setDi(null)} onJadi={(t) => { setDi(null); kabar(t); ulang(); }} />}
        </div>
    );
}

type Dugaan = IsiDaftar["dugaan"][number];
export function Sama({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useDaftar(), d = load.data, [di, setDi] = useState<{ d: Dugaan; sama: boolean } | null>(null);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pemasok yang mungkin sama" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pemasok yang mungkin sama" />
            <Section title="Mungkin pemasok yang sama" subtitle={d.dugaan.length ? `${angka(d.dugaan.length)} pasang` : undefined}>{d.dugaan.length ? <ul style={POLOS}>{d.dugaan.map((x) => (
                <Baris key={`${x.a}|${x.b}`} judul={x.namaA} ket={x.namaB}>
                    <Catatan>{x.sebab.join(" dan ").replace(/^./, (h) => h.toUpperCase())} sama.</Catatan>
                    <span className="fi-btnrow fi-btnrow--teks">{d.hak.kelola && <><Button aria-label={`Usulkan digabung: ${x.namaA} dan ${x.namaB}`} onClick={() => setDi({ d: x, sama: true })}>Usulkan digabung</Button><Button variant="tertiary" aria-label={`Memang berbeda: ${x.namaA} dan ${x.namaB}`} onClick={() => setDi({ d: x, sama: false })}>Memang berbeda</Button></>}<Button variant="tertiary" aria-label={`Buka ${x.namaA}`} onClick={() => buka({ bagian: "daftar", id: x.a })}>Buka pemasok</Button></span>
                </Baris>))}</ul> : <EmptyState title="Tidak ada pemasok yang mirip" message="Yang nama, NPWP, telepon, atau rekeningnya sama tampil di sini untuk diperiksa." />}</Section>
            {d.tunggal.length > 0 && <Section title="Selalu dari pemasok yang sama" subtitle="Barang kantor yang dibeli dua kali atau lebih dalam setahun. Cari pemasok cadangan bila memungkinkan."><ul style={POLOS}>{d.tunggal.map((x) => <Baris key={x.barang} judul={x.barang} ket={`${angka(x.kali)} pembelian, semuanya dari ${x.pemasok}`} />)}</ul></Section>}
            {di && <FormSama {...di} jaga={jaga} onTutup={() => setDi(null)} onJadi={(t) => { setDi(null); kabar(t); ulang(); }} />}
        </div>
    );
}
function FormSama({ d, sama, jaga, onTutup, onJadi }: Bentuk & { d: Dugaan; sama: boolean }) {
    const [id] = useState(uuid), [tujuan, setTujuan] = useState(d.a), [ket, setKet] = useState(""), dari = tujuan === d.a ? d.b : d.a;
    return (
        <DialogIsian jaga={jaga} terisi={ket !== "" || tujuan !== d.a} open onClose={onTutup} title={sama ? "Usulkan digabung" : "Memang pemasok yang berbeda?"} description={sama ? "Diperiksa orang lain dulu. Riwayat yang tidak dipilih pindah ke yang dipilih." : "Pasangan ini tidak ditanyakan lagi."} cancelLabel="Kembali" confirmLabel={sama ? "Kirim usulan" : "Tandai berbeda"} confirmDisabled={ket.trim() ? undefined : sama ? "Tulis alasannya" : "Tulis bedanya"}
            onConfirm={async () => { if (sama) await tindak("gabung", { id, pemasokId: dari, keId: tujuan, alasan: ket }); else await tindak("beda", { pemasokId: d.a, keId: d.b, ket }); onJadi(sama ? "Usulan penggabungan menunggu diperiksa." : "Pasangan itu ditandai berbeda."); }}>
            {sama ? <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Yang tetap dipakai</legend>{([[d.a, d.namaA], [d.b, d.namaB]] as const).map(([k, n]) => <label key={k} className="fi-check"><input type="radio" name="tujuan" checked={tujuan === k} onChange={() => setTujuan(k)} /> <span style={{ overflowWrap: "anywhere" }}>{n}</span></label>)}</fieldset> : <span style={{ overflowWrap: "anywhere" }}>{d.namaA} dan {d.namaB}</span>}
            <IsianPanjang label={sama ? "Kenapa keduanya pemasok yang sama" : "Bedanya"} required nilai={ket} onUbah={setKet} />
        </DialogIsian>
    );
}
