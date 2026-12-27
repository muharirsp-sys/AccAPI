/*
 * Tujuan: Satu kandidat (owner Q409-Q412): datanya, nilai tiap tahap beserta dasarnya, keputusan lanjut atau berhenti, dan penerimaannya sebagai karyawan. Keputusan selalu diambil orang.
 * Caller: ./Rekrutmen. Dependensi: GET ?bagian=kandidat, POST putus|terima /api/rekrutmen; GET /api/karyawan?bagian=susunan untuk penempatan. Main Functions: Kandidat (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Centang } from "@/app/(dashboard)/gaji/bersama";
import type { SusunanKini } from "@/app/(dashboard)/karyawan/Isian";
import { Catatan, Pilih, PilihOrang, Tanggal, Tulis, daftarIsi, useKaryawan, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { IKATAN } from "@/lib/hr/aturan";
import { TAHAP, berikutnya, tahapKecil, type Putusan, type UkuranKandidat } from "@/lib/rekrutmen/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { FormKandidat } from "./Rinci";
import { IsiUraian, LencanaKandidat, alamatBerkas, rataTeks, tindak, useRekrutmen, type IsiKandidat } from "./bersama";

const NILAI = [["1", "1, tidak memenuhi"], ["2", "2, kurang"], ["3", "3, cukup"], ["4", "4, baik"], ["5", "5, sangat baik"]] as const;
const PUTUS: Record<Putusan, string> = { lanjut: "Lanjut", berhenti: "Tidak dilanjutkan", mundur: "Mengundurkan diri", catatan: "Catatan" };
export default function Kandidat({ id, kabar, jaga, onKembali }: { id: string; kabar: (t: string) => void; jaga: Jaga; onKembali: () => void }) {
    const [load, ulang] = useRekrutmen<IsiKandidat>({ bagian: "kandidat", id }), d = load.data, [di, setDi] = useState<Putusan | "ubah" | "terima" | null>(null), form = { jaga, onTutup: () => setDi(null), onJadi: (t: string) => { setDi(null); kabar(t); ulang(); } };
    const k = d?.kandidat, jalan = k?.status === "berjalan", ukuran = (d?.uraian?.ukuran ?? []).filter((u) => u.tahap === k?.tahap), sudah = new Set(d?.tahap.filter((t) => t.tahap === k?.tahap).flatMap((t) => t.nilai.map((n) => n.id))), kurang = ukuran.filter((u) => !sudah.has(u.id)), tutup = d?.butuh.status !== "disetujui", menilai = Boolean(d && jalan && !tutup && ukuran.length && (d.pihak.kelola || d.pihak.pemohon));
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke permintaan</Button></span>
            <Tunggu load={load} ulang={ulang} label="Kandidat" />
            {d && k && <>
                <Section title={k.nama} subtitle={`${d.butuh.jabatan}, ${d.butuh.nomor}`} actions={<LencanaKandidat status={k.status} tahap={k.tahap} />}>
                    <div className="fi-sect-in" style={{ gap: 12 }}>
                        <KeyValues align="start" items={[["Nomor ponsel", k.noHp || "Belum diisi"], ["Email", k.email || "Belum diisi"], ["Datang dari", k.asal], ["Melamar", tanggalWita(k.melamar)], ["Nilai rata-rata", d.jumlah ? `${rataTeks(d.rata)}, dari ${d.jumlah} hal` : rataTeks(null)], ...(k.biaya ? [["Biaya", uang(k.biaya)] as [string, string]] : [])]} />
                        {k.alasan && <Catatan>{k.alasan}</Catatan>}
                        <span className="fi-btnrow">{k.berkas && <a className="fi-btn fi-btn--secondary" href={alamatBerkas(k.id)} target="_blank" rel="noreferrer">Buka berkas lamaran</a>}{d.hak.kelola && jalan && <Button onClick={() => setDi("ubah")}>Ubah data</Button>}</span>
                    </div>
                </Section>
                {jalan && d.hak.kelola && d.lama.length > 0 && <MessageStrip tone="info" title="Mungkin pernah bekerja di sini.">{d.lama.map((o) => `${o.nama} (${o.nomor}${o.bekerja ? ", masih bekerja" : ""})`).join(", ")}. Pastikan orangnya sebelum diterima.</MessageStrip>}
                {jalan && <Section title={TAHAP[k.tahap]} subtitle={k.tahap === "penawaran" ? "Terima sesudah kandidat menyetujui penawarannya" : kurang.length ? `${kurang.length} hal belum dinilai` : undefined}>
                    <div className="fi-sect-in" style={{ gap: 12 }}>
                        {ukuran.length > 0 && <ul className="fi-titik">{ukuran.map((u) => <li key={u.id}>{u.nama}{sudah.has(u.id) ? ", sudah dinilai" : ""}</li>)}</ul>}
                        {tutup && <Catatan>Permintaannya sudah terpenuhi. Kabari kandidat ini, lalu catat tidak dilanjutkan.</Catatan>}
                        {!d.giliran && !menilai && <Catatan>{k.tahap === "persetujuan" ? "Menunggu persetujuan yang berwenang." : k.tahap === "wawancara_user" ? "Menunggu hasil wawancara kepala bagian." : "Sedang diproses HRD."}</Catatan>}
                        <span className="fi-btnrow">
                            {d.giliran && !tutup && k.tahap !== "penawaran" && <Button variant="primary" onClick={() => setDi("lanjut")}>{ukuran.length ? "Nilai dan lanjutkan" : k.tahap === "persetujuan" ? "Setujui" : "Lanjutkan"}</Button>}
                            {k.tahap === "penawaran" && !tutup && d.hak.kelola && <Button variant="primary" disabled={!d.bisaTerima} disabledReason="Butuh izin mengelola data karyawan juga" onClick={() => setDi("terima")}>Terima sebagai karyawan</Button>}
                            {menilai && <Button onClick={() => setDi("catatan")}>Isi nilai saja</Button>}
                            {d.giliran && <Button onClick={() => setDi("berhenti")}>Tidak dilanjutkan</Button>}
                            {d.hak.kelola && <Button variant="tertiary" onClick={() => setDi("mundur")}>Kandidat mengundurkan diri</Button>}
                        </span>
                    </div>
                </Section>}
                <Section title="Riwayat">
                    {d.tahap.length ? <ul style={POLOS}>{[...d.tahap].reverse().map((t) => (
                        <Baris key={t.id} judul={`${TAHAP[t.tahap]}: ${t.putusan === "catatan" && t.nilai.length ? "Dinilai" : PUTUS[t.putusan]}`} ket={`${t.olehNama}, ${waktuWita(t.pada)} WITA`}>
                            {t.catatan && <span style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{t.catatan}</span>}
                            {t.nilai.length > 0 && <ul className="fi-titik">{t.nilai.map((n) => <li key={n.id}><b>{n.nama}: {n.nilai} dari 5.</b> <span style={{ overflowWrap: "anywhere" }}>{n.bukti}</span></li>)}</ul>}
                        </Baris>))}</ul> : <div className="fi-sect-in"><Catatan>Belum ada keputusan atau catatan.</Catatan></div>}
                </Section>
                {d.uraian && <Section title="Uraian jabatan"><div className="fi-sect-in"><details><summary>Lihat uraian dan yang dinilai</summary><IsiUraian isi={d.uraian} /></details></div></Section>}
                {di === "ubah" && <FormKandidat butuhId={d.butuh.id} jabatan={d.butuh.jabatan} hariIni={d.hariIni} lama={k} {...form} />}
                {di === "terima" && <FormTerima d={d} {...form} />}
                {di && di !== "ubah" && di !== "terima" && <FormPutusan d={d} putusan={di} ukuran={di === "lanjut" ? kurang : di === "catatan" && menilai ? ukuran : []} {...form} />}
            </>}
        </div>
    );
}
/** `lanjut` hanya menanyakan yang belum dinilai; `catatan` menilai semuanya lagi, untuk penilai kedua di tahap yang sama. */
function FormPutusan({ d, putusan, ukuran, jaga, onTutup, onJadi }: Bentuk & { d: IsiKandidat; putusan: Putusan; ukuran: readonly UkuranKandidat[] }) {
    const k = d.kandidat, [catatan, setCatatan] = useState(""), [nilai, setNilai] = useState<Record<string, { nilai: string; bukti: string }>>({}), [id] = useState(uuid), isi = (u: string, x: Partial<{ nilai: string; bukti: string }>) => setNilai({ ...nilai, [u]: { ...(nilai[u] ?? { nilai: "", bukti: "" }), ...x } });
    const kosong = ukuran.find((u) => !nilai[u.id]?.nilai || !nilai[u.id]?.bukti.trim()), ke = berikutnya(k.tahap), wajib = putusan === "berhenti" || putusan === "mundur";
    const kata = { lanjut: { judul: ke ? `Lanjut ke ${tahapKecil(ke)}?` : "Lanjutkan?", ket: ukuran.length ? "Beri nilai dan tulis yang Anda lihat atau dengar sendiri." : `${k.nama} pindah ke tahap berikutnya.`, tombol: "Lanjutkan", jadi: ke ? `${k.nama} masuk tahap ${tahapKecil(ke)}.` : "Tersimpan." }, berhenti: { judul: `Tidak melanjutkan ${k.nama}?`, ket: "Datanya tetap tersimpan. Alasannya hanya tentang pekerjaan yang dilamar.", tombol: "Tidak dilanjutkan", jadi: `${k.nama} tidak dilanjutkan.` }, mundur: { judul: `${k.nama} mengundurkan diri?`, ket: "Datanya tetap tersimpan.", tombol: "Catat mengundurkan diri", jadi: `Pengunduran diri ${k.nama} tercatat.` }, catatan: { judul: `Nilai ${k.nama}`, ket: `Tersimpan sebagai penilaian Anda di tahap ${tahapKecil(k.tahap)}, tanpa memindahkan tahapnya.`, tombol: "Simpan nilai", jadi: "Nilainya tersimpan." } }[putusan];
    return (
        <DialogIsian jaga={jaga} terisi={catatan !== "" || Object.keys(nilai).length > 0} open onClose={onTutup} title={kata.judul} description={kata.ket} confirmLabel={kata.tombol} cancelLabel="Kembali" tone={wajib ? "negative" : "primary"}
            confirmDisabled={kosong ? `Lengkapi nilai dan dasar ${kosong.nama}` : putusan === "berhenti" && catatan.trim().length < 15 ? "Tulis alasannya, minimal 15 huruf" : wajib && !catatan.trim() ? "Tulis alasannya" : undefined}
            onConfirm={async () => { await tindak("putus", { id, kandidatId: k.id, tahap: k.tahap, putusan, catatan, nilai: ukuran.map((u) => ({ id: u.id, nilai: Number(nilai[u.id].nilai), bukti: nilai[u.id].bukti })) }); onJadi(kata.jadi); }}>
            {ukuran.map((u) => <fieldset key={u.id} style={{ border: 0, borderTop: "1px solid var(--line)", padding: "12px 0 0", margin: 0, minWidth: 0, display: "grid", gap: 10 }}><legend className="sr-only">{u.nama}</legend><div><b>{u.nama}</b>{u.tanya && <p className="fi-small fi-muted" style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{u.tanya}</p>}</div><Pilih label={`Nilai ${u.nama}`} isi={NILAI} nilai={nilai[u.id]?.nilai ?? ""} onUbah={(x) => isi(u.id, { nilai: x })} /><IsianPanjang label={`Dasar nilai ${u.nama}`} required maks={600} nilai={nilai[u.id]?.bukti ?? ""} onUbah={(bukti) => isi(u.id, { bukti })} /></fieldset>)}
            <IsianPanjang label={wajib ? "Alasan" : "Catatan"} required={wajib} help={putusan === "berhenti" ? "Jangan menulis umur, agama, asal daerah, kesehatan, atau status keluarga." : undefined} maks={2000} nilai={catatan} onUbah={setCatatan} />
        </DialogIsian>
    );
}
function FormTerima({ d, jaga, onTutup, onJadi }: Bentuk & { d: IsiKandidat }) {
    const k = d.kandidat, [load, ulang] = useKaryawan<SusunanKini>({ bagian: "susunan" }), s = load.data, [ids] = useState(() => ({ id: uuid(), karyawanId: uuid(), masaId: uuid(), tugasId: uuid() })), [semula] = useState({ lamaId: "", nama: k.nama, noHp: k.noHp, mulai: "", ikatan: "", ikatanSampai: "", area: "", atasanId: "", divisi: [] as string[] }), [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const lama = d.lama.find((o) => o.id === f.lamaId), pindah = Boolean(lama?.bekerja), berakhir = f.ikatan === "kontrak" || f.ikatan === "percobaan";
    const kurang = !f.lamaId && !f.nama.trim() ? "Isi nama karyawannya" : !f.mulai ? "Isi hari pertamanya" : !pindah && !f.ikatan ? "Pilih status kerjanya" : !pindah && berakhir && !f.ikatanSampai ? "Isi tanggal berakhirnya" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Terima ${k.nama} sebagai karyawan?`} description={pindah ? "Jabatannya diganti mulai tanggal itu. Status kerjanya tidak berubah." : "Data karyawan, status kerja, jabatan, dan daftar pekerjaan karyawan masuk dibuat sekaligus."} facts={[["Jabatan", d.butuh.jabatan], ["Permintaan", d.butuh.nomor]]} factsAlign="start" confirmLabel="Terima" confirmDisabled={kurang}
            onConfirm={async () => { const r = await tindak("terima", { ...ids, kandidatId: k.id, lamaId: f.lamaId || null, nama: f.nama, noHp: f.noHp, mulai: f.mulai, ikatan: f.ikatan, ikatanSampai: f.ikatanSampai || null, area: f.area, atasanId: f.atasanId || null, divisi: f.divisi }); onJadi(`${lama?.nama ?? f.nama.trim()} diterima, mulai ${tanggalWita(f.mulai)}.${r.terpenuhi ? " Permintaannya sudah terpenuhi." : ""}`); }}>
            {d.lama.length > 0 && <FormField label="Pernah bekerja di sini" help="Pilih bila orangnya memang sama, supaya riwayatnya menyatu.">{(a) => <select {...a} className="fi-input" value={f.lamaId} onChange={(e) => ada({ lamaId: e.target.value })}><option value="">Tidak, orang baru</option>{d.lama.map((o) => <option key={o.id} value={o.id}>{o.nama}, {o.nomor}{o.bekerja ? ", masih bekerja" : ""}</option>)}</select>}</FormField>}
            <Isian>
                {!f.lamaId && <><Tulis label="Nama lengkap" maks={120} nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Tulis label="Nomor ponsel" wajib={false} mode="tel" maks={30} nilai={f.noHp} onUbah={(noHp) => ada({ noHp })} /></>}
                <Tanggal label={pindah ? "Mulai di jabatan ini" : "Hari pertama bekerja"} nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} />
                {!pindah && <><Pilih label="Status kerja" isi={daftarIsi(IKATAN)} nilai={f.ikatan} onUbah={(ikatan) => ada({ ikatan, ...(ikatan === "tetap" ? { ikatanSampai: "" } : {}) })} />{f.ikatan && f.ikatan !== "tetap" && <Tanggal label={f.ikatan === "percobaan" ? "Masa percobaan berakhir" : f.ikatan === "kontrak" ? "Kontrak berakhir" : "Sampai tanggal"} wajib={berakhir} dari={f.mulai || undefined} nilai={f.ikatanSampai} onUbah={(ikatanSampai) => ada({ ikatanSampai })} />}</>}
                {s && <PilihOrang label="Atasan" wajib={false} kosong="Tidak ada" help="Yang menyetujui cuti, izin, dan lemburnya." orang={s.orang} kecuali={f.lamaId || undefined} nilai={f.atasanId} onUbah={(atasanId) => ada({ atasanId })} />}
                <Tulis label="Area kerja" wajib={false} maks={120} nilai={f.area} onUbah={(area) => ada({ area })} />
            </Isian>
            {s ? s.divisi.length > 0 && <Centang label="Divisi yang ditangani" isi={s.divisi.map((x) => [x, x] as const)} nilai={f.divisi} onUbah={(divisi) => ada({ divisi })} /> : <Tunggu load={load} ulang={ulang} label="Pilihan atasan" />}
        </DialogIsian>
    );
}
