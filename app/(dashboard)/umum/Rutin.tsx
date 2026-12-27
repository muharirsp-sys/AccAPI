/*
 * Tujuan: Biaya rutin (owner Q538-Q540): listrik, internet, sewa, langganan. Nilainya dibaca dari jurnal Accurate, kenaikan yang tidak biasa ditandai, dan bulan yang belum tercatat disebutkan.
 * Caller: ./Umum. Dependensi: GET ?bagian=rutin|pilihanRutin|pilihan, POST rutin|isiRutin /api/umum. Main Functions: Rutin (default). Side Effects: HTTP. Tidak membayar apa pun.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Uang, angkaUang, beda } from "@/app/(dashboard)/gaji/bersama";
import { Catatan, Pilih, Tanggal, Tulis, bulat, daftarIsi, uuid } from "@/app/(dashboard)/karyawan/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Tunggu, angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { geser } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";
import { KELOMPOK_RUTIN, TIAP, bulanJatuh, tanggalJatuh, type KelompokRutin } from "@/lib/umum/tempat-aturan";
import { Foto, IsianFoto, angka, jml, tindak, uang, usePilihan, useUmum, type Dasar, type IsiPilihanRutin, type IsiRutin } from "./bersama";

type R = IsiRutin["rows"][number];
const bulanTeks = (b: string) => `${b.slice(5)}/${b.slice(0, 4)}`;
/** Tagihan sampai bulan ini, yang terbaru dulu; paling lama setahun ke belakang. */
const daftarBulan = (r: R, hariIni: string) => { const x: string[] = []; for (let t = `${hariIni.slice(0, 7)}-15`; x.length < 13; t = `${geser(`${t.slice(0, 7)}-01`, -1).slice(0, 7)}-15`) x.push(t.slice(0, 7)); return x.filter((b) => bulanJatuh(r, b)); };
const berikut = (r: R, hariIni: string) => { for (let t = `${hariIni.slice(0, 7)}-15`, i = 0; i < 13; i += 1, t = `${geser(`${t.slice(0, 7)}-01`, 32).slice(0, 7)}-15`) { const b = t.slice(0, 7); if (bulanJatuh(r, b) && tanggalJatuh(b, r.tanggal) >= hariIni) return tanggalJatuh(b, r.tanggal); } return null; };
type Di = { jenis: "ubah"; r?: R } | { jenis: "isi"; r: R };
export default function Rutin({ kabar, jaga }: Dasar) {
    const [load, ulang] = useUmum<IsiRutin>({ bagian: "rutin" }), d = load.data, [semua, setSemua] = useState(false), [di, setDi] = useState<Di | null>(null);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Biaya rutin" />;
    const tutup = () => setDi(null), form = { jaga, hariIni: d.hariIni, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, kelola = d.hak.kelola, aktif = d.rows.filter((r) => r.aktif), perlu = aktif.filter((r) => r.nilai.periksa || r.nilai.belum.length || r.dobel.length), lama = d.rows.length - aktif.length, rows = (semua ? d.rows : aktif).slice().sort((a, b) => Number(perlu.includes(b)) - Number(perlu.includes(a))), tambah = kelola ? <Button onClick={() => setDi({ jenis: "ubah" })}>Daftarkan biaya</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Biaya rutin" />
            <Section title="Biaya rutin" subtitle={d.rows.length ? `${angka(aktif.length)} berjalan${perlu.length ? `, ${angka(perlu.length)} perlu dilihat` : ""}` : undefined} actions={d.rows.length ? tambah : undefined}>
                {d.rows.length > 0 && <div className="fi-sect-in"><Catatan>{d.bacaSampai ? `Yang dihubungkan ke akun Accurate dibaca dari jurnalnya sampai ${tanggalWita(d.bacaSampai)}. Pembayarannya tetap lewat Finance.` : "Jurnal Accurate belum terbaca, jadi nilainya belum bisa ditampilkan."}</Catatan></div>}
                {rows.length ? <ul style={POLOS}>{rows.map((r) => <SatuRutin key={r.id} r={r} hariIni={d.hariIni} onUbah={kelola ? () => setDi({ jenis: "ubah", r }) : undefined} onIsi={kelola && r.aktif ? () => setDi({ jenis: "isi", r }) : undefined} />)}</ul> : <EmptyState title="Belum ada biaya rutin" message="Mulai dari listrik, internet, sewa, dan langganan. Nilainya bisa dibaca sendiri dari Accurate." action={tambah} />}
                {lama > 0 && <span className="fi-btnrow fi-btnrow--teks" style={{ padding: "8px 18px" }}><Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Sembunyikan yang sudah berhenti" : `Tampilkan ${angka(lama)} yang sudah berhenti`}</Button></span>}
            </Section>
            {di?.jenis === "ubah" && <FormRutin r={di.r} hubung={d.hak.atur} {...form} />}
            {di?.jenis === "isi" && <FormIsi r={di.r} {...form} />}
        </div>
    );
}
function SatuRutin({ r, hariIni, onUbah, onIsi }: { r: R; hariIni: string; onUbah?: () => void; onIsi?: () => void }) {
    const n = r.nilai, t = berikut(r, hariIni), naik = (x: number | null, apa: string) => (x ? `${apa} ${x > 0 ? "naik" : "turun"} ${angka(Math.abs(x))}%` : ""), beda3 = [naik(n.naik, "Nilainya"), naik(n.naikPakai, "pemakaiannya"), naik(n.naikFaktur, "banyaknya faktur penjualan")].filter(Boolean).join(", ");
    return (
        <Baris judul={r.nama} ket={[KELOMPOK_RUTIN[r.kelompok], r.pemasok, r.aktif && t && `dibayar berikutnya ${tanggalWita(t)}`, r.pic && `diurus ${r.pic}`].filter(Boolean).join(", ")} lencana={!r.aktif ? <StatusBadge tone="neu">Berhenti</StatusBadge> : n.periksa ? <StatusBadge tone="warn">Naik tidak biasa</StatusBadge> : n.belum.length ? <StatusBadge tone="warn">Belum tercatat</StatusBadge> : r.dobel.length ? <StatusBadge tone="info">Mungkin ganda</StatusBadge> : undefined}>
            <span>{n.akhir ? <><b className="fi-tnum">{uang(n.akhir.nilai)}</b> untuk {bulanTeks(n.akhir.bulan)}{n.biasa ? `, biasanya ${uang(Math.round(n.biasa))}` : ""}.</> : r.perkiraan ? `Diperkirakan ${uang(r.perkiraan)}. Belum ada tagihan yang tercatat.` : "Belum ada tagihan yang tercatat."}</span>
            {n.periksa && beda3 && <Catatan>{beda3}. Periksa pemakaian dan tagihannya.</Catatan>}
            {n.belum.length > 0 && <Catatan>{r.akun ? "Belum ada di Accurate" : "Belum dicatat"}: {n.belum.map(bulanTeks).join(", ")}.</Catatan>}
            {r.dobel.length > 0 && <Catatan>Pemasoknya sama dengan {r.dobel.join(", ")}. Pastikan keduanya masih dipakai.</Catatan>}
            <Catatan>{r.akun ? `Dari akun ${r.akun} ${r.akunNama ?? ""}${r.kata ? `, keterangan yang memuat "${r.kata}"` : ""}.` : "Belum dihubungkan ke akun Accurate, jadi nilainya dicatat dari tagihannya."}{r.dokumen ? ` Perjanjian: ${r.dokumen}.` : r.dokumenTutup ? " Perjanjiannya hanya terlihat oleh yang boleh membukanya di menu Dokumen." : ""}{r.ket ? ` ${r.ket}` : ""}</Catatan>
            {r.bulan.some((b) => b.nilai || b.pakai) && <details><summary>Lihat per bulan</summary><ul className="fi-titik">{r.bulan.slice().reverse().map((b) => { const c = r.catatan.find((x) => x.bulan === b.bulan); return <li key={b.bulan}>{bulanTeks(b.bulan)}: {b.nilai ? uang(b.nilai) : "belum ada nilainya"}{b.pakai !== null ? `, ${jml(b.pakai, r.satuan)}` : ""}{c?.bukti ? `, bukti ${c.bukti}` : ""} <Foto id={c?.fotoId ?? null} label="Lihat tagihan" untuk={`${r.nama} ${bulanTeks(b.bulan)}`} /></li>; })}</ul></details>}
            {(onIsi || onUbah) && <span className="fi-btnrow fi-btnrow--teks">{onIsi && <Button aria-label={`${r.akun ? "Catat pemakaian" : "Catat tagihan"} ${r.nama}`} onClick={onIsi}>{r.akun ? "Catat pemakaian" : "Catat tagihan"}</Button>}{onUbah && <Button variant="tertiary" aria-label={`Ubah ${r.nama}`} onClick={onUbah}>Ubah</Button>}</span>}
        </Baris>
    );
}
type Alat = Bentuk & { hariIni: string };
function FormRutin({ r, hubung, hariIni, jaga, onTutup, onJadi }: Alat & { r?: R; hubung: boolean }) {
    const [load, ulang] = useUmum<IsiPilihanRutin>({ bagian: "pilihanRutin" }), [umum] = usePilihan(), p = load.data, [id] = useState(() => r?.id ?? uuid());
    const [semula] = useState({ nama: r?.nama ?? "", kelompok: r?.kelompok ?? "" as KelompokRutin | "", pemasokId: r?.pemasokId ?? "", dokumenId: r?.dokumenId ?? "", tiap: String(r?.tiap ?? 1), tanggal: r ? String(r.tanggal) : "", mulai: r?.mulai ?? `${hariIni.slice(0, 7)}-01`, sampai: r?.sampai ?? "", perkiraan: r?.perkiraan ? keIsian(r.perkiraan) : "", akun: r?.akun ?? "", kata: r?.kata ?? "", satuan: r?.satuan ?? "", picId: r?.picId ?? "", ket: r?.ket ?? "", aktif: r?.aktif ?? true });
    const [f, setF] = useState(semula), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), tanggal = bulat(f.tanggal), perkiraan = f.perkiraan.trim() ? angkaUang(f.perkiraan) : null;
    const kurang = !f.nama.trim() ? "Isi nama biayanya" : !f.kelompok ? "Pilih kelompoknya" : !tanggal || tanggal < 1 || tanggal > 31 ? "Isi tanggal bayarnya, 1 sampai 31" : !f.mulai ? "Isi tanggal mulainya" : f.sampai && f.sampai < f.mulai ? "Tanggal berakhir harus sesudah tanggal mulai" : f.perkiraan.trim() && !perkiraan ? "Perkiraan harus angka bulat" : r && !beda(f, semula) ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={beda(f, semula)} open onClose={onTutup} title={r ? `Ubah ${r.nama}` : "Daftarkan biaya rutin"} confirmLabel="Simpan" confirmDisabled={kurang} onConfirm={async () => { await tindak("rutin", { ...f, id, baru: !r, versi: r?.diubah ?? "", tiap: Number(f.tiap), tanggal, perkiraan }); onJadi(`${f.nama.trim()} tersimpan.`); }}>
            <Tunggu load={load} ulang={ulang} label="Pilihan" />
            <Isian><Tulis label="Nama biaya" help="Misalnya Listrik gudang." nilai={f.nama} onUbah={(nama) => ada({ nama })} /><Pilih label="Kelompok" isi={daftarIsi(KELOMPOK_RUTIN)} nilai={f.kelompok} onUbah={(x) => ada({ kelompok: x as KelompokRutin | "" })} /></Isian>
            <Isian><Pilih label="Ditagih" kosong="" isi={Object.entries(TIAP)} nilai={f.tiap} onUbah={(tiap) => ada({ tiap })} /><Tulis label="Dibayar tanggal" mode="numeric" maks={2} nilai={f.tanggal} onUbah={(x) => ada({ tanggal: x })} /></Isian>
            <Isian><Tanggal label="Tagihan pertama" help="Bulannya menentukan bulan tagihan berikutnya." nilai={f.mulai} onUbah={(mulai) => ada({ mulai })} /><Tanggal label="Berakhir" wajib={false} nilai={f.sampai} onUbah={(sampai) => ada({ sampai })} /></Isian>
            <Isian><Pilih label="Pemasok" wajib={false} kosong="Tidak ada di daftar" isi={(p?.pemasok ?? []).map((x) => [x.id, x.nama] as const)} nilai={f.pemasokId} onUbah={(pemasokId) => ada({ pemasokId })} />{p && (p.dokumen.length > 0 || f.dokumenId !== "") && <Pilih label="Perjanjian" wajib={false} kosong="Belum ada" isi={[...p.dokumen, ...(r?.dokumenId && r.dokumen && !p.dokumen.some((x) => x.id === r.dokumenId) ? [{ id: r.dokumenId, nama: r.dokumen }] : [])].map((x) => [x.id, x.nama] as const)} nilai={f.dokumenId} onUbah={(dokumenId) => ada({ dokumenId })} />}</Isian>
            {r?.dokumenTutup && <Catatan>Perjanjiannya sudah dihubungkan, tetapi akun Anda tidak bisa membukanya. Hubungannya tidak berubah saat ini disimpan.</Catatan>}
            {hubung ? <><Pilih label="Akun biaya di Accurate" wajib={false} kosong="Belum dihubungkan" help="Nilai tiap bulan dibaca dari jurnal akun ini." isi={(p?.akun ?? []).map((x) => [x.no, `${x.no} ${x.nama}`] as const)} nilai={f.akun} onUbah={(akun) => ada({ akun, kata: akun ? f.kata : "" })} />{f.akun && <Tulis label="Hanya jurnal yang keterangannya memuat" wajib={false} maks={60} help="Kosong berarti seluruh akun. Isi bila satu akun dipakai beberapa biaya." nilai={f.kata} onUbah={(kata) => ada({ kata })} />}</> : <Catatan>{r?.akun ? `Dihubungkan ke akun ${r.akun} ${r.akunNama ?? ""}.` : "Akun Accurate-nya dihubungkan oleh yang mengatur Urusan Umum."}</Catatan>}
            <Isian><Uang label="Perkiraan sekali bayar" wajib={false} nilai={f.perkiraan} onUbah={(x) => ada({ perkiraan: x })} /><Tulis label="Satuan pemakaian" wajib={false} maks={20} help="Misalnya kWh, meter kubik, atau pengguna." nilai={f.satuan} onUbah={(satuan) => ada({ satuan })} /></Isian>
            <Pilih label="Penanggung jawab" wajib={false} kosong="Belum ada" isi={(umum.data?.karyawan ?? []).map((k) => [k.id, k.nama] as const)} nilai={f.picId} onUbah={(picId) => ada({ picId })} />
            <IsianPanjang label="Catatan" maks={600} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
            {r && <label className="fi-check"><input type="checkbox" checked={f.aktif} onChange={(e) => ada({ aktif: e.target.checked })} /> Masih berjalan</label>}
        </DialogIsian>
    );
}
function FormIsi({ r, hariIni, jaga, onTutup, onJadi }: Alat & { r: R }) {
    const bulanAda = daftarBulan(r, hariIni), awal = [...r.nilai.belum].reverse().find((b) => bulanAda.includes(b)) ?? bulanAda[0] ?? "", isian = (b: string) => { const c = r.catatan.find((x) => x.bulan === b); return { nilai: c?.nilai == null ? "" : keIsian(c.nilai), pakai: c?.pakai == null ? "" : keIsian(c.pakai), bukti: c?.bukti ?? "", ket: c?.ket ?? "" }; };
    const [bulan, setBulan] = useState(awal), [f, setF] = useState(() => isian(awal)), [foto, setFoto] = useState<File | null>(null), ada = (x: Partial<typeof f>) => setF({ ...f, ...x }), lama = r.catatan.find((x) => x.bulan === bulan), nilai = f.nilai.trim() ? angkaUang(f.nilai) : null, pakai = f.pakai.trim() ? angkaIsian(f.pakai) : null, ubah = beda(f, isian(bulan)) || foto !== null;
    const kurang = !bulan ? "Belum ada bulan yang ditagih" : f.nilai.trim() && !nilai ? "Nilainya harus angka bulat" : f.pakai.trim() && (pakai === null || pakai < 0) ? "Pemakaiannya harus angka" : nilai === null && pakai === null ? (r.akun ? "Isi pemakaiannya" : "Isi nilai atau pemakaiannya") : nilai !== null && !f.bukti.trim() ? "Isi nomor tagihan atau bukti bayarnya" : !ubah ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={ubah} open onClose={onTutup} title={r.akun ? `Pemakaian ${r.nama}` : `Tagihan ${r.nama}`} description={r.akun ? "Nilai rupiahnya sudah dibaca dari Accurate." : "Hanya catatan. Pembayarannya tetap lewat Finance."} confirmLabel="Simpan" confirmDisabled={kurang} onConfirm={async () => { await tindak("isiRutin", { rutinId: r.id, bulan, nilai, pakai, bukti: f.bukti, ket: f.ket, versi: lama?.versi ?? "" }, foto); onJadi(`${r.nama} ${bulanTeks(bulan)} tersimpan.`); }}>
            {bulanAda.length ? <Pilih label="Untuk bulan" kosong="" help={lama ? "Sudah pernah dicatat, jadi ini membetulkannya." : undefined} isi={bulanAda.map((b) => [b, bulanTeks(b)] as const)} nilai={bulan} onUbah={(b) => { setBulan(b); setF(isian(b)); }} /> : <MessageStrip tone="info" title="Belum ada bulan yang ditagih.">Periksa tanggal tagihan pertamanya.</MessageStrip>}
            <Isian>{!r.akun && <Uang label="Nilai tagihan" wajib={false} nilai={f.nilai} onUbah={(x) => ada({ nilai: x })} />}<Tulis label={r.satuan ? `Pemakaian (${r.satuan})` : "Pemakaian"} wajib={Boolean(r.akun)} mode="decimal" maks={14} nilai={f.pakai} onUbah={(x) => ada({ pakai: x })} /></Isian>
            <Tulis label="Nomor tagihan atau bukti bayar" wajib={nilai !== null} nilai={f.bukti} onUbah={(bukti) => ada({ bukti })} />
            <IsianFoto label="Foto tagihan" berkas={foto} onUbah={setFoto} /><IsianPanjang label="Catatan" maks={300} nilai={f.ket} onUbah={(ket) => ada({ ket })} />
        </DialogIsian>
    );
}
