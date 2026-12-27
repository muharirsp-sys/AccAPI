/*
 * Tujuan: Pemeriksaan, bagian Risiko dan kewajiban (owner Q614-Q621, Q624): kewajiban yang punya tanggal, risiko dengan satu penanggung jawab dan nilainya sebelum serta sesudah tindakan, dan angka dari data yang dibandingkan dengan batas yang ditetapkan.
 * Caller: ./Pemeriksaan. Dependensi: GET /api/pemeriksaan?bagian=risiko, POST risiko|kewajiban|selesaiKewajiban, ./bersama. Main Functions: Risiko (default), FormRisiko, FormKewajiban, DialogSelesai. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, KeyValues, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { DAMPAK, KATEGORI_KEWAJIBAN, KATEGORI_RISIKO, PELUANG, UKURAN_RISIKO, ULANG, jatuhTempoBerikut, keadaanKewajiban, skor, tingkatRisiko, type UkuranRisiko, type Ulang } from "@/lib/periksa/aturan";
import type { BarisKewajiban, BarisRisiko, isiRisiko } from "@/lib/periksa/lihat";
import { tanggalWita } from "@/lib/tampil";
import { tindak, usePeriksa, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiRisiko>> & { hak: Hak; hariIni: string };
type Dialog = { jenis: "risiko"; r?: BarisRisiko } | { jenis: "kewajiban"; k?: BarisKewajiban } | { jenis: "selesai"; k: BarisKewajiban };
const KEADAAN = { lewat: { label: "Lewat jatuh tempo", tone: "neg" }, dekat: { label: "Sebentar lagi", tone: "warn" }, aman: { label: "Masih lama", tone: "neu" } } as const;
const ukur = (k: UkuranRisiko, n: number | null) => (n === null ? "Belum terbaca" : UKURAN_RISIKO[k].satuan === "persen" ? `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%` : `${angka(Math.round(n))} ${UKURAN_RISIKO[k].satuan}`);
const lewatBatas = (r: BarisRisiko, d: Isi) => { const n = r.ukuran ? d.ukuran[r.ukuran] : null; return r.status === "aktif" && n !== null && r.batas !== null && n > r.batas; };
export default function Risiko({ kabar, jaga }: Dasar) {
    const [load, ulang] = usePeriksa<Isi>({ bagian: "risiko" }), d = load.data, [di, setDi] = useState<Dialog | null>(null), [lama, setLama] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Risiko dan kewajiban" />;
    const boleh = d.hak.catat || d.hak.atur, tutup = () => setDi(null), selesai = (x: string) => { tutup(); ulang(); kabar(x); }, kewajiban = d.kewajiban.filter((k) => lama || k.status === "aktif"), risiko = d.risiko.filter((r) => lama || r.status === "aktif"), arsip = d.kewajiban.length + d.risiko.length - d.kewajiban.filter((k) => k.status === "aktif").length - d.risiko.filter((r) => r.status === "aktif").length;
    const tambahK = boleh ? <Button onClick={() => setDi({ jenis: "kewajiban" })}>Tambah kewajiban</Button> : undefined, tambahR = boleh ? <Button onClick={() => setDi({ jenis: "risiko" })}>Tambah risiko</Button> : undefined, segera = kewajiban.filter((k) => k.status === "aktif" && keadaanKewajiban(k.jatuhTempo, k.ingatHari, d.hariIni) !== "aman").length;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Risiko dan kewajiban" />
            <Section title="Kewajiban" subtitle={segera ? `${angka(segera)} perlu dikerjakan sekarang` : undefined} actions={kewajiban.length ? tambahK : undefined}>
                {!kewajiban.length ? <EmptyState title="Belum ada kewajiban yang dicatat" message="Contohnya lapor pajak, perpanjangan izin, STNK, dan kontrak principal." action={tambahK} /> : <ul style={POLOS}>{kewajiban.map((k) => { const s = KEADAAN[keadaanKewajiban(k.jatuhTempo, k.ingatHari, d.hariIni)]; return (
                    <Baris key={k.id} judul={k.nama} ket={`${k.kategori}. ${tanggalWita(k.jatuhTempo)}, ${ULANG[k.ulang].toLowerCase()}. ${k.pic}`} lencana={k.status === "selesai" ? <StatusBadge tone="pos">Selesai</StatusBadge> : <StatusBadge tone={s.tone}>{s.label}</StatusBadge>}>
                        {(k.rujukan || k.catatan) && <p className="fi-small fi-muted" style={{ margin: 0, overflowWrap: "anywhere" }}>{[k.rujukan, k.catatan].filter(Boolean).join(". ")}</p>}
                        {k.tahan && <p className="fi-small" style={{ margin: 0 }}>Dokumennya jangan dimusnahkan, masih dipakai pemeriksaan.</p>}
                        {boleh && <span className="fi-btnrow">{k.status === "aktif" && <Button onClick={() => setDi({ jenis: "selesai", k })}>Sudah dikerjakan</Button>}<Button variant="tertiary" aria-label={`Ubah ${k.nama}`} onClick={() => setDi({ jenis: "kewajiban", k })}>Ubah</Button></span>}
                    </Baris>); })}</ul>}
            </Section>
            <Section title="Risiko" subtitle="Yang paling tinggi sesudah tindakannya ada di atas" actions={risiko.length ? tambahR : undefined}>
                {!risiko.length ? <EmptyState title="Belum ada risiko yang dicatat" message="Satu risiko punya satu penanggung jawab dan satu tindakan." action={tambahR} /> : <ul style={POLOS}>{risiko.map((r) => { const awal = tingkatRisiko(skor(r.peluang, r.dampak)), sisa = tingkatRisiko(skor(r.sisaPeluang, r.sisaDampak)), lewat = lewatBatas(r, d); return (
                    <Baris key={r.id} judul={r.uraian} ket={`${r.kategori}. ${r.pic}`} lencana={r.status === "selesai" ? <StatusBadge tone="neu">Sudah tidak berlaku</StatusBadge> : lewat ? <StatusBadge tone="neg">Lewat batas</StatusBadge> : <StatusBadge tone={sisa.tone}>Risiko {sisa.label.toLowerCase()}</StatusBadge>}>
                        <KeyValues align="start" items={[["Akibatnya", r.akibat], ["Tindakan", r.tindakan], ["Sebelum tindakan", `${awal.label}. ${PELUANG[r.peluang - 1]}, dampak ${DAMPAK[r.dampak - 1].toLowerCase()}`], ["Sesudah tindakan", `${sisa.label}. ${PELUANG[r.sisaPeluang - 1]}, dampak ${DAMPAK[r.sisaDampak - 1].toLowerCase()}`], ...(r.ukuran ? [[UKURAN_RISIKO[r.ukuran].nama, `${ukur(r.ukuran, d.ukuran[r.ukuran])}, batasnya ${ukur(r.ukuran, r.batas)}`] as [string, string]] : []), ["Ditinjau lagi", `${tanggalWita(r.tinjau)}${r.status === "aktif" && r.tinjau < d.hariIni ? ", sudah lewat" : ""}`], ...(r.catatan ? [["Catatan", r.catatan] as [string, string]] : [])]} />
                        {boleh && <span className="fi-btnrow"><Button variant="tertiary" aria-label={`Ubah ${r.uraian}`} onClick={() => setDi({ jenis: "risiko", r })}>Ubah</Button></span>}
                    </Baris>); })}</ul>}
            </Section>
            <Section title="Angka yang bisa dipantau" subtitle="Dihitung dari data Accurate yang tersalin di sini"><div className="fi-sect-in"><DaftarNilai label="Angka yang bisa dipantau" items={(Object.keys(UKURAN_RISIKO) as UkuranRisiko[]).map((k) => ({ key: k, nama: UKURAN_RISIKO[k].nama, ket: UKURAN_RISIKO[k].ket, nilai: ukur(k, d.ukuran[k]) }))} /></div></Section>
            {arsip > 0 && <span className="fi-btnrow"><Button variant="tertiary" onClick={() => setLama(!lama)}>{lama ? "Sembunyikan yang selesai" : `Tampilkan ${angka(arsip)} yang selesai`}</Button></span>}
            {di?.jenis === "risiko" && <FormRisiko r={di.r} d={d} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Risiko tersimpan.")} />}
            {di?.jenis === "kewajiban" && <FormKewajiban k={di.k} jaga={jaga} onTutup={tutup} onJadi={() => selesai("Kewajiban tersimpan.")} />}
            {di?.jenis === "selesai" && <DialogSelesai k={di.k} jaga={jaga} onTutup={tutup} onJadi={(berikut) => selesai(berikut ? `${di.k.nama} selesai. Berikutnya ${tanggalWita(berikut)}.` : `${di.k.nama} selesai.`)} />}
        </div>
    );
}
type Bentuk = { jaga: Dasar["jaga"]; onTutup: () => void };
const Pilih = ({ label, isi, nilai, onUbah }: { label: string; isi: readonly (readonly [string, string])[]; nilai: string; onUbah: (v: string) => void }) => <FormField label={label} required>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => onUbah(e.target.value)}><option value="">Pilih</option>{isi.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField>;
const Tulis = ({ label, nilai, onUbah, wajib = true, maks = 80 }: { label: string; nilai: string; onUbah: (v: string) => void; wajib?: boolean; maks?: number }) => <FormField label={label} required={wajib}>{(a) => <input {...a} className="fi-input" maxLength={maks} value={nilai} onChange={(e) => onUbah(e.target.value)} />}</FormField>;
const sama = (x: readonly string[]) => x.map((s) => [s, s] as const), lima = (x: readonly string[]) => x.map((s, i) => [String(i + 1), s] as const);
function FormRisiko({ r, d, jaga, onTutup, onJadi }: Bentuk & { r?: BarisRisiko; d: Isi; onJadi: () => void }) {
    const s = (n?: number) => (n ? String(n) : ""), semula = { kategori: r?.kategori ?? "", uraian: r?.uraian ?? "", akibat: r?.akibat ?? "", pic: r?.pic ?? "", tindakan: r?.tindakan ?? "", peluang: s(r?.peluang), dampak: s(r?.dampak), sisaPeluang: s(r?.sisaPeluang), sisaDampak: s(r?.sisaDampak), ukuran: r?.ukuran ?? "", batas: r?.batas === null || r?.batas === undefined ? "" : angka(r.batas), tinjau: r?.tinjau ?? "", status: r?.status ?? "aktif", catatan: r?.catatan ?? "" };
    const [f, setF] = useState(semula), [id] = useState(() => r?.id ?? crypto.randomUUID()), batas = f.batas.trim() ? angkaIsian(f.batas) : null, n = (x: string) => Number(x), ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    const kurang = !f.kategori ? "Pilih jenis risikonya" : !f.uraian.trim() || !f.akibat.trim() || !f.tindakan.trim() ? "Isi risiko, akibat, dan tindakannya" : !f.pic.trim() ? "Isi satu penanggung jawab" : !f.peluang || !f.dampak || !f.sisaPeluang || !f.sisaDampak ? "Pilih peluang dan dampaknya" : skor(n(f.sisaPeluang), n(f.sisaDampak)) > skor(n(f.peluang), n(f.dampak)) ? "Nilai sesudah tindakan tidak bisa lebih besar daripada sebelumnya" : f.ukuran && (batas === null || batas < 0) ? "Isi angka batasnya" : !f.tinjau ? "Pilih tanggal ditinjau lagi" : !r && f.tinjau < d.hariIni ? "Tanggal ditinjau lagi mulai hari ini" : f.status === "selesai" && !f.catatan.trim() ? "Tulis kenapa sudah tidak berlaku" : r && JSON.stringify(f) === JSON.stringify(semula) ? "Belum ada yang diubah" : undefined;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={r ? "Ubah risiko" : "Tambah risiko"} confirmLabel="Simpan risiko" confirmDisabled={kurang}
            onConfirm={async () => { await tindak("risiko", { id, versi: r?.versi ?? "", ...f, peluang: n(f.peluang), dampak: n(f.dampak), sisaPeluang: n(f.sisaPeluang), sisaDampak: n(f.sisaDampak), batas: f.ukuran ? batas : null }); onJadi(); }}>
            <Pilih label="Jenis risiko" isi={sama(KATEGORI_RISIKO)} nilai={f.kategori} onUbah={(kategori) => ada({ kategori })} />
            <IsianPanjang label="Risikonya" required nilai={f.uraian} onUbah={(uraian) => ada({ uraian })} />
            <IsianPanjang label="Akibatnya bila terjadi" required nilai={f.akibat} onUbah={(akibat) => ada({ akibat })} />
            <Isian><Pilih label="Peluang sekarang" isi={lima(PELUANG)} nilai={f.peluang} onUbah={(peluang) => ada({ peluang })} /><Pilih label="Dampak sekarang" isi={lima(DAMPAK)} nilai={f.dampak} onUbah={(dampak) => ada({ dampak })} /></Isian>
            <IsianPanjang label="Tindakan untuk menguranginya" required nilai={f.tindakan} onUbah={(tindakan) => ada({ tindakan })} />
            <Isian><Pilih label="Peluang sesudah tindakan" isi={lima(PELUANG)} nilai={f.sisaPeluang} onUbah={(sisaPeluang) => ada({ sisaPeluang })} /><Pilih label="Dampak sesudah tindakan" isi={lima(DAMPAK)} nilai={f.sisaDampak} onUbah={(sisaDampak) => ada({ sisaDampak })} />
                <Tulis label="Penanggung jawab" nilai={f.pic} onUbah={(pic) => ada({ pic })} /><FormField label="Ditinjau lagi" required>{(a) => <input {...a} type="date" min={r ? undefined : d.hariIni} className="fi-input" value={f.tinjau} onChange={(e) => ada({ tinjau: e.target.value })} />}</FormField></Isian>
            {d.hak.atur && <Isian><FormField label="Angka yang dipantau">{(a) => <select {...a} className="fi-input" value={f.ukuran} onChange={(e) => ada({ ukuran: e.target.value as UkuranRisiko | "", ...(e.target.value ? {} : { batas: "" }) })}><option value="">Tidak ada</option>{(Object.keys(UKURAN_RISIKO) as UkuranRisiko[]).map((k) => <option key={k} value={k}>{UKURAN_RISIKO[k].nama}</option>)}</select>}</FormField>{f.ukuran && <FormField label={`Batasnya (${UKURAN_RISIKO[f.ukuran].satuan})`} required help={`Sekarang ${ukur(f.ukuran, d.ukuran[f.ukuran])}`}>{(a) => <input {...a} className="fi-input" inputMode="decimal" value={f.batas} onChange={(e) => ada({ batas: e.target.value })} />}</FormField>}</Isian>}
            {r && <><label className="fi-check"><input type="checkbox" checked={f.status === "selesai"} onChange={(e) => ada({ status: e.target.checked ? "selesai" : "aktif" })} /> Risiko ini sudah tidak berlaku</label><IsianPanjang label="Catatan" required={f.status === "selesai"} nilai={f.catatan} onUbah={(catatan) => ada({ catatan })} /></>}
        </DialogIsian>
    );
}
function FormKewajiban({ k, jaga, onTutup, onJadi }: Bentuk & { k?: BarisKewajiban; onJadi: () => void }) {
    const semula = { kategori: k?.kategori ?? "", nama: k?.nama ?? "", jatuhTempo: k?.jatuhTempo ?? "", ulang: k?.ulang ?? "tidak" as Ulang, ingatHari: String(k?.ingatHari ?? 14), pic: k?.pic ?? "", rujukan: k?.rujukan ?? "", tahan: k?.tahan ?? false, status: k?.status ?? "aktif", catatan: k?.catatan ?? "" };
    const [f, setF] = useState(semula), [id] = useState(() => k?.id ?? crypto.randomUUID()), hari = /^\d+$/.test(f.ingatHari.trim()) ? Number(f.ingatHari) : null, ada = (x: Partial<typeof f>) => setF({ ...f, ...x });
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={k ? "Ubah kewajiban" : "Tambah kewajiban"} confirmLabel="Simpan kewajiban"
            confirmDisabled={!f.kategori ? "Pilih jenisnya" : !f.nama.trim() ? "Tulis namanya" : !f.jatuhTempo ? "Pilih jatuh temponya" : !f.pic.trim() ? "Isi satu penanggung jawab" : hari === null || hari > 365 ? "Pengingat 0 sampai 365 hari" : k && JSON.stringify(f) === JSON.stringify(semula) ? "Belum ada yang diubah" : undefined} onConfirm={async () => { await tindak("kewajiban", { id, versi: k?.versi ?? "", ...f, ingatHari: hari }); onJadi(); }}>
            <Tulis label="Nama kewajiban" maks={160} nilai={f.nama} onUbah={(nama) => ada({ nama })} />
            <Isian>
                <Pilih label="Jenis" isi={sama(KATEGORI_KEWAJIBAN)} nilai={f.kategori} onUbah={(kategori) => ada({ kategori })} /><Tulis label="Penanggung jawab" nilai={f.pic} onUbah={(pic) => ada({ pic })} />
                <FormField label="Jatuh tempo" required>{(a) => <input {...a} type="date" className="fi-input" value={f.jatuhTempo} onChange={(e) => ada({ jatuhTempo: e.target.value })} />}</FormField><Pilih label="Berulang" isi={Object.entries(ULANG)} nilai={f.ulang} onUbah={(x) => ada({ ulang: (x || "tidak") as Ulang })} />
                <FormField label="Diingatkan sebelumnya (hari)" required>{(a) => <input {...a} className="fi-input" inputMode="numeric" value={f.ingatHari} onChange={(e) => ada({ ingatHari: e.target.value })} />}</FormField><Tulis label="Nomor atau tempat dokumen" wajib={false} maks={300} nilai={f.rujukan} onUbah={(rujukan) => ada({ rujukan })} />
            </Isian>
            <label className="fi-check"><input type="checkbox" checked={f.tahan} onChange={(e) => ada({ tahan: e.target.checked })} /> Dokumennya jangan dimusnahkan dulu</label>
            {k && <><label className="fi-check"><input type="checkbox" checked={f.status === "selesai"} onChange={(e) => ada({ status: e.target.checked ? "selesai" : "aktif" })} /> Kewajiban ini sudah tidak berlaku</label><IsianPanjang label="Catatan" nilai={f.catatan} onUbah={(catatan) => ada({ catatan })} /></>}
        </DialogIsian>
    );
}
function DialogSelesai({ k, jaga, onTutup, onJadi }: Bentuk & { k: BarisKewajiban; onJadi: (berikut: string | null) => void }) {
    const [f, setF] = useState({ catatan: "", rujukan: "" }), berikut = jatuhTempoBerikut(k.jatuhTempo, k.ulang);
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.catatan || f.rujukan)} open onClose={onTutup} title={`${k.nama} sudah dikerjakan?`} description={berikut ? `Jatuh tempo berikutnya menjadi ${tanggalWita(berikut)}.` : "Kewajiban ini tidak berulang, jadi langsung selesai."} confirmLabel="Simpan" confirmDisabled={f.catatan.trim() ? undefined : "Tulis buktinya"} onConfirm={async () => { await tindak("selesaiKewajiban", { id: k.id, versi: k.versi, ...f }); onJadi(berikut); }}>
            <IsianPanjang label="Bukti atau yang sudah dikerjakan" required nilai={f.catatan} onUbah={(catatan) => setF({ ...f, catatan })} />
            <Tulis label="Nomor atau tempat dokumen yang baru" wajib={false} maks={300} nilai={f.rujukan} onUbah={(rujukan) => setF({ ...f, rujukan })} />
        </DialogIsian>
    );
}
