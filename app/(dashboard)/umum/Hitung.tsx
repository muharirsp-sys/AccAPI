/*
 * Tujuan: Hitung aset (owner Q505): mencocokkan yang tercatat dengan yang ada di tempatnya, satu per satu, termasuk barang yang belum terdaftar. Bedanya dicatat, tidak langsung mengubah data asetnya.
 * Caller: ./Umum. Dependensi: GET ?bagian=hitung|hitungan|pilihan, POST bukaHitung|catatHitung|tutupHitung /api/umum. Main Functions: Hitung (default), RinciHitung. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Pilih, Tulis, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { waktuWita } from "@/lib/tampil";
import { HASIL_HITUNG, type HasilHitung } from "@/lib/umum/aturan";
import { Lokasi } from "./Aset";
import { angka, tindak, usePilihan, useUmum, type Dasar, type IsiHitung, type IsiRinciHitung, type Satu } from "./bersama";

export default function Hitung({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useUmum<IsiHitung>({ bagian: "hitung" }), d = load.data, [baru, setBaru] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Hitung aset" />;
    const mulai = d.hak.kelola && <Button variant="primary" onClick={() => setBaru(true)}>Mulai menghitung</Button>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Hitung aset" />
            <Section title="Hitungan" actions={mulai || undefined}>
                {d.rows.length ? <ul style={POLOS}>{d.rows.map((h) => <Baris key={h.id} judul={h.judul} ket={[h.lokasi || "Semua tempat", `dimulai ${h.oleh}, ${waktuWita(h.pada)} WITA`, h.ditutup && `ditutup ${h.ditutup}`].filter(Boolean).join(", ")} lencana={<StatusBadge tone={h.ditutup ? "pos" : "info"}>{h.ditutup ? "Selesai" : "Sedang dihitung"}</StatusBadge>}>
                    <Catatan>{angka(h.sudah)} dari {angka(h.semua)} aset sudah dihitung{h.beda ? `, ${angka(h.beda)} tidak sesuai catatan` : ""}{h.temuan ? `, ${angka(h.temuan)} barang belum terdaftar` : ""}.</Catatan>
                    <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${h.judul}`} onClick={() => buka({ bagian: "hitung", id: h.id })}>{h.ditutup ? "Lihat hasil" : "Lanjutkan"}</Button></span>
                </Baris>)}</ul> : <EmptyState title="Belum pernah menghitung aset" message="Daftar yang harus dicari disusun dari aset yang tercatat di tempat itu." />}
            </Section>
            {baru && <Mulai jaga={jaga} onTutup={() => setBaru(false)} onJadi={(t, id) => { setBaru(false); jaga.isian(false); buka({ bagian: "hitung", id }); kabar(t); }} />}
        </div>
    );
}
function Mulai({ jaga, onTutup, onJadi }: Omit<Bentuk, "onJadi"> & { onJadi: (teks: string, id: string) => void }) {
    const [load] = usePilihan(), [id] = useState(uuid), [judul, setJudul] = useState(""), [lokasi, setLokasi] = useState("");
    return <DialogIsian jaga={jaga} terisi={judul !== "" || lokasi !== ""} open onClose={onTutup} title="Mulai menghitung aset" confirmLabel="Mulai" confirmDisabled={judul.trim() ? undefined : "Isi nama hitungannya"} onConfirm={async () => { const r = await tindak("bukaHitung", { id, judul, lokasi }); onJadi(`${angka(Number(r.jumlah ?? 0))} aset siap dihitung.`, id); }}><Tulis label="Nama hitungan" maks={80} help="Misalnya Hitung aset Januari." nilai={judul} onUbah={setJudul} /><Pilih label="Tempat" wajib={false} kosong="Semua tempat" isi={(load.data?.lokasi ?? []).map((l) => [l, l] as const)} nilai={lokasi} onUbah={setLokasi} /></DialogIsian>;
}

type H = IsiRinciHitung["rows"][number];
const lencana = (r: H) => (r.hasil ? <StatusBadge tone={r.hasil === "ada" ? "pos" : r.hasil === "tiada" ? "neg" : "warn"} wrap>{HASIL_HITUNG[r.hasil]}</StatusBadge> : <StatusBadge tone="neu">Belum dihitung</StatusBadge>);
export function RinciHitung({ id, kabar, jaga, buka, onKembali }: Satu) {
    const [load, ulang] = useUmum<IsiRinciHitung>({ bagian: "hitungan", id }), d = load.data, [cari, setCari] = useState(""), [belumSaja, setBelumSaja] = useState(true), [di, setDi] = useState<H | "temuan" | "tutup" | null>(null), [sibuk, setSibuk] = useState(""), [salah, setSalah] = useState(""), q = cari.trim().toUpperCase();
    const hanyaBelum = belumSaja && !d?.ditutup, rows = (d?.rows ?? []).filter((r) => (!hanyaBelum || !r.hasil || q !== "") && (!q || [r.kode, r.nama, r.seri, r.pemegang, r.lokasi].some((x) => x.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${hanyaBelum}`);
    if (!d) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Hitungan" /><Button onClick={onKembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Hitungan" />;
    const belum = d.rows.filter((r) => !r.hasil).length, beda = d.rows.filter((r) => r.hasil && r.hasil !== "ada"), tulis = d.hak.kelola && !d.ditutup, tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } };
    const ada = async (r: H) => { setSibuk(r.id); setSalah(""); try { await tindak("catatHitung", { hitungId: id, asetId: r.id, hasil: "ada", ket: "" }); ulang(); } catch (e) { setSalah(e instanceof Error ? e.message : "Belum tersimpan. Coba lagi."); } finally { setSibuk(""); } };
    const aksi = (r: H) => tulis && <span className="fi-btnrow fi-btnrow--teks">{r.hasil !== "ada" && <Button busy={sibuk === r.id} aria-label={`${r.kode} ada`} onClick={() => void ada(r)}>Ada</Button>}<Button variant="tertiary" aria-label={`Catat ${r.kode} tidak sesuai`} onClick={() => setDi(r)}>Tidak sesuai</Button></span>;
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Hitungan" />
            {salah && <MessageStrip tone="neg" title="Belum tersimpan." onClose={() => setSalah("")}>{salah}</MessageStrip>}
            <Section title={d.judul} subtitle={`${angka(d.rows.length - belum)} dari ${angka(d.rows.length)} sudah dihitung`}>
                <div className="fi-sect-in">
                    <Catatan>{d.lokasi || "Semua tempat"}. Dimulai {d.oleh}, {waktuWita(d.pada)} WITA{d.ditutup ? `, ditutup ${d.ditutup}` : ""}.</Catatan>
                    <div style={{ maxWidth: 360 }}><FormField label="Cari aset">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Kode, nama, atau nomor seri" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>
                    {tulis && <><label className="fi-check"><input type="checkbox" checked={belumSaja} onChange={(e) => setBelumSaja(e.target.checked)} /> Hanya yang belum dihitung</label><span className="fi-btnrow"><Button onClick={() => setDi("temuan")}>Ada barang belum terdaftar</Button><Button variant="primary" disabled={belum > 0} disabledReason={belum ? `${angka(belum)} aset belum dihitung` : undefined} onClick={() => setDi("tutup")}>Tutup hitungan</Button></span></>}
                </div>
            </Section>
            <ResponsiveTable title="Aset yang dihitung" count={rows.length} rows={tampil} rowKey={(r) => r.id} empty={q ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari, atau catat sebagai barang belum terdaftar." } : { title: "Semua sudah dihitung", message: d.ditutup ? undefined : "Tutup hitungannya supaya hasilnya tidak berubah lagi." }}
                columns={[{ key: "nama", header: "Aset", cell: (r) => <>{r.nama}<div className="fi-small fi-muted">{[r.kode, r.seri && `seri ${r.seri}`].filter(Boolean).join(", ")}</div></> }, { key: "tempat", header: "Menurut catatan", cell: (r) => [r.lokasi, r.pemegang].filter(Boolean).join(", ") || "Tempat belum diisi" }, { key: "hasil", header: "Hasil", cell: (r) => <>{lencana(r)}{r.ket && <div className="fi-small fi-muted">{r.ket}</div>}</> }, ...(tulis ? [{ key: "aksi", header: "Tindakan", cell: aksi }] : [])]}
                mobileItem={(r) => <BarisPonsel nama={r.nama} title={[r.lokasi, r.pemegang].filter(Boolean).join(", ") || "Tempat belum diisi"} meta={[r.kode, r.seri && `seri ${r.seri}`, r.ket].filter(Boolean).join(". ")} badge={lencana(r)} aksi={aksi(r)} />} />
            {lagi}
            {d.temuan.length > 0 && <Section title="Barang belum terdaftar" subtitle={angka(d.temuan.length)}><ul style={POLOS}>{d.temuan.map((t, i) => <Baris key={i} judul={t.nama} ket={`${t.lokasi}, ditemukan ${t.oleh}`}>{t.ket && <Catatan>{t.ket}</Catatan>}</Baris>)}</ul></Section>}
            {d.ditutup && beda.length > 0 && <Section title="Yang harus ditindaklanjuti" subtitle={`${angka(beda.length)} tidak sesuai catatan`}><ul style={POLOS}>{beda.map((r) => <Baris key={r.id} judul={`${r.kode} ${r.nama}`} ket={r.ket} lencana={lencana(r)}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka ${r.kode}`} onClick={() => buka({ bagian: "aset", id: r.id })}>Buka asetnya</Button></span></Baris>)}</ul></Section>}
            {di === "temuan" && <Temuan id={id} {...form} />}
            {di && di !== "temuan" && di !== "tutup" && <TidakSesuai id={id} r={di} {...form} />}
            <ConfirmDialog open={di === "tutup"} onClose={tutup} title={`Tutup ${d.judul}?`} description="Sesudah ditutup hasilnya tidak bisa diubah. Data asetnya sendiri tidak berubah; yang tidak sesuai diperbaiki satu per satu." facts={[["Sesuai", angka(d.rows.length - beda.length)], ["Tidak sesuai", angka(beda.length)], ["Belum terdaftar", angka(d.temuan.length)]]} confirmLabel="Tutup hitungan" onConfirm={async () => { await tindak("tutupHitung", { id }); form.onJadi(`${d.judul} ditutup.`); }} />
        </div>
    );
}
function TidakSesuai({ id, r, jaga, onTutup, onJadi }: Bentuk & { id: string; r: H }) {
    const [semula] = useState({ hasil: r.hasil && r.hasil !== "ada" ? r.hasil : "" as HasilHitung | "", ket: r.ket }), [hasil, setHasil] = useState(semula.hasil), [ket, setKet] = useState(semula.ket);
    return <DialogIsian jaga={jaga} terisi={hasil !== semula.hasil || ket !== semula.ket} open onClose={onTutup} title={`${r.kode} ${r.nama}`} description={`Menurut catatan: ${[r.lokasi, r.pemegang].filter(Boolean).join(", ") || "tempat belum diisi"}.`} confirmLabel="Simpan" confirmDisabled={!hasil ? "Pilih hasilnya" : !ket.trim() ? "Tulis keterangannya" : undefined} onConfirm={async () => { await tindak("catatHitung", { hitungId: id, asetId: r.id, hasil, ket }); onJadi(`${r.kode} dicatat.`); }}><Pilih label="Hasilnya" isi={daftarIsi(HASIL_HITUNG).filter(([k]) => k !== "ada")} nilai={hasil} onUbah={(x) => setHasil(x as HasilHitung)} /><IsianPanjang label="Keterangan" required maks={300} help="Misalnya ada di mana, dipegang siapa, atau nomor seri yang tertulis." nilai={ket} onUbah={setKet} /></DialogIsian>;
}
function Temuan({ id, jaga, onTutup, onJadi }: Bentuk & { id: string }) {
    const [load] = usePilihan(), [nama, setNama] = useState(""), [lokasi, setLokasi] = useState(""), [ket, setKet] = useState("");
    return <DialogIsian jaga={jaga} terisi={nama !== "" || lokasi !== "" || ket !== ""} open onClose={onTutup} title="Catat barang belum terdaftar" description="Didaftarkan sebagai aset sesudah asalnya jelas." confirmLabel="Simpan" confirmDisabled={!nama.trim() ? "Isi nama barangnya" : !lokasi.trim() ? "Isi tempatnya" : undefined} onConfirm={async () => { await tindak("catatHitung", { hitungId: id, temuan: { nama, lokasi, ket } }); onJadi(`${nama.trim()} dicatat.`); }}><Tulis label="Nama barang" maks={120} nilai={nama} onUbah={setNama} /><Lokasi pilihan={load.data} wajib label="Ditemukan di" nilai={lokasi} onUbah={setLokasi} /><IsianPanjang label="Ciri atau keterangan" maks={300} nilai={ket} onUbah={setKet} /></DialogIsian>;
}
