/*
 * Tujuan: Membandingkan hitungan aplikasi dengan hitungan perusahaan sampai owner menyatakannya sama (owner Q372). Sebelum itu tidak ada gaji yang bisa dinyatakan siap dibayarkan.
 * Caller: ./Periode. Dependensi: GET ?bagian=banding, POST sama /api/gaji, ./Unggah. Main Functions: Banding (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import type { muatBanding } from "@/lib/gaji/banding";
import type { isiPeriode } from "@/lib/gaji/lihat";
import { waktuWita } from "@/lib/tampil";
import FormUnggah from "./Unggah";
import { tindak, useGaji, type Dasar, type Hak } from "./bersama";

type Isi = NonNullable<Awaited<ReturnType<typeof isiPeriode>>>;
type Satu = Awaited<ReturnType<typeof muatBanding>>[number];
/** `ke` = penghitung perubahan; rinciannya dimuat ulang sesudah unggah atau hitung ulang. */
export default function Banding({ d, ke, hak, jaga, buka, onJadi }: Pick<Dasar, "jaga" | "buka"> & { d: Isi; ke: number; hak: Hak; onJadi: (teks: string) => void }) {
    const [di, setDi] = useState<"unggah" | "sama" | "cabut" | null>(null), [lihat, setLihat] = useState(false), p = d.periode, b = d.banding, sudah = p.samaPada !== null, tutup = () => setDi(null), jadi = (x: string) => { tutup(); onJadi(x); };
    const ringkas = !b.dibanding ? "Belum ada hitungan perusahaan untuk bulan ini" : `${angka(b.dibanding)} orang dibandingkan, ${b.selisih ? `${angka(b.selisih)} berbeda` : "semuanya sama"}${b.tanpa ? `, ${angka(b.tanpa)} tanpa pembanding` : ""}`;
    return (
        <Section title="Dibanding hitungan perusahaan" subtitle={ringkas} actions={hak.kelola ? <Button onClick={() => setDi("unggah")}>{b.dibanding ? "Unggah lagi" : "Unggah hitungan perusahaan"}</Button> : undefined}>
            <div className="fi-sect-in" style={{ gap: 12 }}>
                <span className="fi-btnrow">{sudah ? <StatusBadge tone="pos">Sudah dinyatakan sama</StatusBadge> : <StatusBadge tone="warn">Masih dibandingkan</StatusBadge>}{sudah && <span className="fi-small fi-muted">{p.samaNama}, {waktuWita(p.samaPada as unknown as string)} WITA{p.samaAlasan ? `. ${p.samaAlasan}` : ""}</span>}</span>
                <span className="fi-btnrow fi-btnrow--teks">{b.dibanding > 0 && <Button aria-expanded={lihat} onClick={() => setLihat(!lihat)}>{lihat ? "Sembunyikan perbandingan" : "Lihat perbandingan"}</Button>}{hak.sahkan && (sudah ? <Button variant="tertiary" onClick={() => setDi("cabut")}>Cabut pernyataannya</Button> : b.dibanding > 0 && <Button variant={b.selisih || b.tanpa ? "secondary" : "primary"} onClick={() => setDi("sama")}>Nyatakan sudah sama</Button>)}</span>
            </div>
            {lihat && b.dibanding > 0 && <Rincian key={`${p.id}|${ke}`} id={p.id} buka={buka} />}
            {di === "unggah" && <FormUnggah guna="banding" periodeId={p.id} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
            {(di === "sama" || di === "cabut") && <FormSama cabut={di === "cabut"} d={d} jaga={jaga} onTutup={tutup} onJadi={jadi} />}
        </Section>
    );
}
function Rincian({ id, buka }: { id: string; buka: Dasar["buka"] }) {
    const [load, ulang] = useGaji<{ rows: Satu[] }>({ bagian: "banding", id }), [semua, setSemua] = useState(false), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perbandingan" />;
    const beda = d.rows.filter((r) => !r.beda || r.beda.length), rows = semua ? d.rows : beda, sebab = (r: Satu) => (r.beda ? r.beda.filter((x) => x.nama !== "Yang diterima").map((x) => x.nama).join(", ") || (r.beda.length ? "Hanya jumlah akhirnya" : "Sama") : r.sistem === null ? "Tidak ada di hitungan aplikasi" : "Tidak ada di hitungan perusahaan"), selisih = (r: Satu) => (r.beda ? uang((r.sistem ?? 0) - (r.perusahaan ?? 0)) : "-");
    return (
        <ResponsiveTable title={semua ? "Semua orang" : "Yang berbeda"} count={rows.length} rows={rows} rowKey={(r) => r.karyawanId} actions={<Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Hanya yang berbeda" : `Tampilkan ${angka(d.rows.length)} orang`}</Button>} empty={{ title: "Tidak ada yang berbeda", message: "Semua yang dibandingkan sama sampai rupiahnya." }}
            columns={[{ key: "nama", header: "Nama", cell: (r) => <>{r.nama}<div className="fi-small fi-muted">{r.nomor}</div></> }, { key: "sistem", header: "Aplikasi", align: "end", cell: (r) => uang(r.sistem) }, { key: "perusahaan", header: "Perusahaan", align: "end", cell: (r) => uang(r.perusahaan) }, { key: "selisih", header: "Selisih", align: "end", cell: selisih }, { key: "sebab", header: "Yang berbeda", secondary: true, cell: sebab }]}
            rincian={{ nama: (r) => r.nama, isi: (r) => <div className="grid gap-2">{r.beda && r.beda.length > 0 && <DaftarNilai label={`Selisih ${r.nama}`} items={r.beda.map((x) => ({ key: x.nama, nama: x.nama, ket: `Aplikasi ${uang(x.sistem)}, perusahaan ${uang(x.perusahaan)}`, nilai: uang(x.beda) }))} />}{r.sistem !== null && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={() => buka({ bagian: "gajian", id, orang: r.karyawanId })}>Buka gajinya</Button></span>}</div> }}
            mobileItem={(r) => <ListItem nama={r.nama} amount={selisih(r)} title={sebab(r)} meta={`Aplikasi ${uang(r.sistem)}, perusahaan ${uang(r.perusahaan)}`} />} />
    );
}
function FormSama({ cabut, d, jaga, onTutup, onJadi }: { cabut: boolean; d: Isi; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (t: string) => void }) {
    const [alasan, setAlasan] = useState(""), b = d.banding, perlu = cabut || b.selisih > 0 || b.tanpa > 0;
    return (
        <DialogIsian jaga={jaga} terisi={alasan !== ""} open onClose={onTutup} title={cabut ? "Cabut pernyataan sudah sama?" : `Nyatakan hitungan ${d.periode.nama} sudah sama?`} description={cabut ? "Gaji yang belum dinyatakan siap dibayarkan akan tertahan lagi sampai ada bulan lain yang dinyatakan sama." : "Sesudah ini gaji yang disahkan bisa dinyatakan siap dibayarkan, untuk bulan ini dan berikutnya."} confirmLabel={cabut ? "Cabut pernyataan" : "Nyatakan sama"} cancelLabel="Kembali" tone={cabut ? "negative" : "primary"}
            facts={cabut ? undefined : [["Dibandingkan", `${angka(b.dibanding)} orang`], ["Berbeda", `${angka(b.selisih)} orang`], ["Tanpa pembanding", `${angka(b.tanpa)} orang`]]} confirmDisabled={perlu && !alasan.trim() ? (cabut ? "Tulis alasannya" : "Masih ada yang berbeda, jadi tulis alasannya") : undefined}
            onConfirm={async () => { await tindak("sama", { periodeId: d.periode.id, alasan, ...(cabut ? { cabut: true } : {}) }); onJadi(cabut ? "Pernyataannya sudah dicabut." : `Hitungan ${d.periode.nama} dinyatakan sudah sama.`); }}><IsianPanjang label="Alasan" required={perlu} maks={300} nilai={alasan} onUbah={setAlasan} /></DialogIsian>
    );
}
