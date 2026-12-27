/*
 * Tujuan: Penilaian satu masa (owner Q387, Q392): siapa yang sudah dan belum dinilai, dan membuat penilaian untuk yang dipilih. `tim` = hanya orang yang dinilai pemilik akun, dipakai Halaman Saya.
 * Caller: ./Penilaian, ../saya/Kinerja. Dependensi: GET ?bagian=daftar, POST buat /api/penilaian. Main Functions: Daftar (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Pilih } from "@/app/(dashboard)/karyawan/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, MessageStrip, ResponsiveTable, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { STATUS_NILAI, jenisMasa } from "@/lib/kinerja/aturan";
import { hariIniWita } from "@/lib/tampil";
import { LencanaNilai, angka, pilihanMasa, tindak, usePenilaian, type IsiDaftar } from "./bersama";

type Orang = IsiDaftar["rows"][number];
const KEADAAN: readonly (readonly [string, string])[] = [["belum", "Belum dibuat"], ["draf", STATUS_NILAI.draf], ["dikirim", STATUS_NILAI.dikirim], ["selesai", STATUS_NILAI.selesai]];
export default function Daftar({ masa: minta, tim = false, kabar, onMasa, onBuka, onSusunan }: { masa: string; tim?: boolean; kabar: (t: string) => void; onMasa: (m: string) => void; onBuka: (id: string, masa: string) => void; onSusunan?: () => void }) {
    const [pilihan] = useState(() => pilihanMasa(hariIniWita())), masa = pilihan.some(([m]) => m === minta) ? minta : pilihan[0][0];
    const [load, ulang] = usePenilaian<IsiDaftar>({ bagian: "daftar", masa, ...(tim ? { tim: "1" } : {}) }), d = load.data, [cari, setCari] = useState(""), [bagian, setBagian] = useState(""), [keadaan, setKeadaan] = useState(""), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [tanya, setTanya] = useState(false);
    const q = cari.trim().toUpperCase(), rows = (d?.rows ?? []).filter((o) => (!bagian || o.bagian === bagian) && (!keadaan || (o.status ?? "belum") === keadaan) && (!q || `${o.nama} ${o.nomor} ${o.jabatan}`.toUpperCase().includes(q))), { tampil, lagi } = useSebagian(rows, `${masa}|${bagian}|${keadaan}|${q}`);
    const atas = <div style={{ maxWidth: 360 }}><Pilih label="Masa penilaian" wajib={false} kosong="" isi={pilihan} nilai={masa} onUbah={(m) => { if (m) onMasa(m); }} /></div>;
    if (!d) return <div className="grid gap-4">{atas}<Tunggu load={load} ulang={ulang} label="Penilaian" /></div>;
    const lain = d.lain.filter((x) => pilihan.some(([m]) => m === x.masa)), boleh = tim || d.hak.kelola, bisa = (o: Orang) => boleh && !o.id && !o.kurang, terpilih = d.rows.filter((o) => pilih.has(o.karyawanId) && bisa(o)), daftarBagian = [...new Set(d.rows.map((o) => o.bagian).filter(Boolean))].sort(), semuaBisa = rows.filter(bisa), sebab = [...new Set(d.rows.map((o) => o.kurang).filter(Boolean))];
    const buka = (o: Orang) => o.id && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Buka penilaian ${o.nama}`} onClick={() => onBuka(o.id!, masa)}>Buka</Button></span>, reset = () => { setCari(""); setBagian(""); setKeadaan(""); };
    const lencana = (o: Orang) => <>{o.status === "dikirim" && o.keberatan ? <StatusBadge tone="warn">{o.keberatan} keberatan</StatusBadge> : <LencanaNilai status={o.status} ditanggapi={o.ditanggapi} />}{o.kurang && <div className="fi-small fi-muted">{o.kurang}</div>}</>;
    const nilai = (o: Orang) => (o.nilai === null ? "-" : angka(o.nilai)), dasar = (o: Orang) => (o.nilai !== null && o.terhitung < 100 ? `dari ${o.terhitung}% bobot` : "");
    return (
        <div className="grid gap-4">
            {atas}
            <Tunggu load={load} ulang={ulang} label="Penilaian" />
            {lain.length > 0 && <MessageStrip tone="info" title="Masa lain juga menunggu jawaban Anda."><span className="fi-btnrow" style={{ marginTop: 6 }}>{lain.map((x) => <Button key={x.masa} onClick={() => onMasa(x.masa)}>{pilihan.find(([m]) => m === x.masa)![1]} ({angka(x.jumlah)})</Button>)}</span></MessageStrip>}
            {d.rows.length > 10 && <div className="grid gap-3 sm:grid-cols-3"><FormField label="Cari">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" placeholder="Nama, nomor, atau jabatan" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField><Pilih label="Keadaan" wajib={false} kosong="Semua keadaan" isi={KEADAAN} nilai={keadaan} onUbah={setKeadaan} />{daftarBagian.length > 1 && <Pilih label="Bagian kerja" wajib={false} kosong="Semua bagian" isi={daftarBagian.map((b) => [b, b] as const)} nilai={bagian} onUbah={setBagian} />}</div>}
            <ResponsiveTable title={terpilih.length ? `${angka(terpilih.length)} dipilih` : `Penilaian ${d.nama}`} count={rows.length} rows={tampil} rowKey={(o) => o.karyawanId} rowLabel={(o) => `Pilih ${o.nama}`} {...(d.rows.some(bisa) ? { selected: pilih, onSelectedChange: setPilih, selectableRow: bisa } : {})}
                actions={terpilih.length ? <Button variant="primary" onClick={() => setTanya(true)}>Buat penilaian ({angka(terpilih.length)})</Button> : semuaBisa.length ? <Button onClick={() => setPilih(new Set(semuaBisa.map((o) => o.karyawanId)))}>Pilih semua yang bisa dibuat</Button> : onSusunan && jenisMasa(masa) === "bulan" && sebab.some((s) => s.startsWith("Ukuran")) ? <Button onClick={onSusunan}>Atur ukuran tiap jabatan</Button> : undefined}
                empty={d.rows.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari atau pilihannya.", action: <Button onClick={reset}>Tampilkan semua</Button> } : tim ? { title: "Belum ada orang yang Anda nilai", message: "HRD mengatur siapa atasannya di susunan karyawan." } : { title: "Belum ada karyawan yang terdaftar", message: "Daftarkan dulu di menu Karyawan." }}
                columns={[{ key: "nama", header: "Nama", cell: (o) => <>{o.nama}<div className="fi-small fi-muted">{o.jabatan || o.nomor}</div></> }, ...(tim ? [] : [{ key: "bagian", header: "Bagian", secondary: true, cell: (o: Orang) => o.bagian || "Belum diisi" }, { key: "atasan", header: "Penilai", secondary: true, cell: (o: Orang) => o.atasan || "Belum ada atasan" }]), { key: "nilai", header: "Nilai", align: "end", cell: (o) => <><b>{nilai(o)}</b>{dasar(o) && <div className="fi-small fi-muted">{dasar(o)}</div>}</> }, { key: "status", header: "Keadaan", cell: lencana }, { key: "aksi", header: "Tindakan", cell: buka }]}
                mobileItem={(o) => <BarisPonsel nama={o.nama} amount={o.nilai === null ? undefined : nilai(o)} title={o.jabatan || o.nomor} meta={dasar(o)} badge={lencana(o)} aksi={buka(o)} />} />
            {lagi}
            <ConfirmDialog open={tanya} onClose={() => setTanya(false)} title={`Buat ${angka(terpilih.length)} penilaian ${d.nama}?`} description={jenisMasa(masa) === "bulan" ? "Angka dari aplikasi diambil sekarang. Karyawan baru melihatnya sesudah dikirim." : "Nilainya rata-rata penilaian bulanan yang sudah selesai. Karyawan baru melihatnya sesudah dikirim."} confirmLabel="Buat penilaian" confirmDisabled={terpilih.length > 300 ? "Paling banyak 300 orang sekaligus" : undefined}
                onConfirm={async () => { const r = await tindak("buat", { masa, orang: terpilih.map((o) => o.karyawanId) }); setTanya(false); setPilih(new Set()); kabar(`${angka(Number(r.jumlah))} penilaian dibuat${r.dilewati ? `, ${angka(Number(r.dilewati))} sudah ada` : ""}.`); ulang(); }} />
        </div>
    );
}
