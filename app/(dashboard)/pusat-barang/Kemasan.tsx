/*
 * Tujuan: Generasi kemasan dan ganti nama (P1.2, owner Q94A-Q94B, Q160-Q160C, Q833): kemasan lama dan baru di satu kode Accurate, cek fisik sisa kemasan lama per gudang,
 *   dan penulisan nama baru ke Accurate sesudah semuanya habis.
 * Caller: ./PusatBarang. Dependensi: GET|POST /api/pusat-barang, ./bersama. Main Functions: Kemasan (default), GantiNama, RincianGanti. Side Effects: HTTP; "Jalankan" mengubah nama di Accurate.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { CATATAN_MIN, IZIN_PB, LABEL_GANTI, LABEL_USULAN, NAMA_MAKS, RE_TRANSIT, UMUR_CEK_HARI, type StatusGanti, type StatusUsulan, type StokGudang } from "@/lib/pusat-barang/aturan";
import type { BarisGanti, BarisKemasan, PilihanBarang } from "@/lib/pusat-barang/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angkaIsian, PilihBarang, Tunggu, tindak, URL_PB, useBagian, useSebagian, type Bersama } from "./bersama";

const NADA_U: Record<StatusUsulan, Tone> = { usulan: "warn", sah: "pos", ditolak: "neu" };
const NADA_G: Record<StatusGanti, Tone> = { usulan: "warn", menunggu_stok: "info", dijalankan: "info", selesai: "pos", periksa: "neg", ditolak: "neu", batal: "neu" };
type Keadaan = { namaSekarang: string; stok: StokGudang[] | null; siap: boolean; kurang: string[] };

export default function Kemasan(p: Bersama) {
    const { izin, berubah } = p, [load, ulang] = useBagian<BarisKemasan>("kemasan"), [putus, setPutus] = useState<{ k: BarisKemasan; keputusan: "sah" | "ditolak" } | null>(null);
    const boleh = izin.includes(IZIN_PB.sahkan), { tampil, lagi } = useSebagian(load.data ?? [], "");
    const tombol = (k: BarisKemasan) => boleh && k.status === "usulan" ? <span className="fi-btnrow"><Button aria-label={`Setujui ${k.nama}`} onClick={() => setPutus({ k, keputusan: "sah" })}>Setujui…</Button><Button variant="tertiary" aria-label={`Tolak ${k.nama}`} onClick={() => setPutus({ k, keputusan: "ditolak" })}>Tolak…</Button></span> : null;
    return (
        <div className="grid gap-3">
            <GantiNama {...p} />
            <Section id="kemasan" title="Kemasan" subtitle="Kode principal lama dan baru untuk barang yang sama">
                <Tunggu load={load} ulang={ulang} label="Kemasan" />
                {load.data && <ResponsiveTable<BarisKemasan> title="Kemasan" rows={tampil} rowKey={(k) => String(k.id)} empty={{ title: "Belum ada kemasan yang dicatat", message: "Usulkan dari bagian Barang baru sesudah dibandingkan." }}
                    columns={[{ key: "nama", header: "Kemasan", cell: (k) => <><b>{k.nama}</b><span className="fi-small" style={{ display: "block" }}>{k.principal}, kode {k.kodePrincipal}</span></> }, { key: "barang", header: "Barang di Accurate", cell: (k) => <>{k.itemNo}<span className="fi-small" style={{ display: "block" }}>{k.namaBarang}</span></> },
                        { key: "isi", header: "Isi dan mulai", secondary: true, cell: (k) => `${k.isi ? `${k.isi} per karton, ` : ""}sejak ${tanggalWita(k.berlakuSejak)}` }, { key: "status", header: "Status", cell: (k) => <StatusBadge tone={NADA_U[k.status]}>{LABEL_USULAN[k.status]}</StatusBadge> },
                        ...(boleh ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                    mobileItem={(k) => <div><ListItem doc={k.kodePrincipal} title={k.nama} meta={`${k.itemNo} ${k.namaBarang ?? ""}`} badge={<StatusBadge tone={NADA_U[k.status]}>{LABEL_USULAN[k.status]}</StatusBadge>} />{tombol(k) && <div className="px-3">{tombol(k)}</div>}</div>} />}
                {lagi}
            </Section>
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={putus.keputusan === "sah" ? "Setujui kemasan ini?" : "Tolak kemasan ini?"} confirmLabel={putus.keputusan === "sah" ? "Setujui" : "Tolak"} factsAlign="start" reason={putus.keputusan === "ditolak" ? { label: "Alasan", min: CATATAN_MIN } : undefined}
                facts={[["Kemasan", putus.k.nama], ["Kode principal", `${putus.k.kodePrincipal} (${putus.k.principal})`], ["Barcode", putus.k.barcode || "Tidak ada"], ["Barang di Accurate", `${putus.k.itemNo} ${putus.k.namaBarang ?? ""}`], ["Diusulkan", putus.k.dibuatNama],
                    ...(putus.keputusan === "sah" ? [["Hitungan pesanan", `Satuan ${putus.k.satuanOrder || "belum diketahui"}, ${putus.k.isiOrder ? `${putus.k.isiOrder.toLocaleString("id-ID")} per karton` : "isi per karton belum diketahui"}`] as [string, string]] : []),
                    ["Akibat", putus.keputusan === "sah" ? "Kode principal ini menunjuk barang tersebut, jadi pesanan dan promonya dihitung bersama kemasan lain" : "Kode principalnya tidak dihubungkan"]]}
                onConfirm={async (catatan) => { const h = await tindak("kemasan_putus", { id: putus.k.id, keputusan: putus.keputusan, catatan }); setPutus(null); ulang();
                    berubah(`${putus.k.nama}: ${LABEL_USULAN[putus.keputusan].toLowerCase()}.${typeof h.isiMapping === "number" ? ` Kode ini masih dihitung ${h.isiMapping} per karton saat memproses order. Ubah isinya di Mapping Principal bila memang sudah berganti.` : ""}`); }} />}
        </div>
    );
}

type Buka = { apa: "sah" | "ditolak" | "batal" | "selesai" | "cek" | "jalan"; g: BarisGanti };
function GantiNama({ izin, otomatis, berubah }: Bersama) {
    const [load, ulang] = useBagian<BarisGanti>("ganti"), [buka, setBuka] = useState<Buka | null>(null), [usul, setUsul] = useState(false), [atur, setAtur] = useState(false), [galat, setGalat] = useState(""), [versi, setVersi] = useState(0);
    const tutup = () => setBuka(null), selesai = (teks: string) => { tutup(); setVersi((n) => n + 1); ulang(); berubah(teks); }, g = buka?.g;
    const periksa = async (x: BarisGanti) => { setGalat(""); try { selesai(`${x.itemNo}: ${(await tindak("ganti_periksa", { id: x.id })).pesan}`); } catch (e) { setGalat(e instanceof Error ? e.message : "Belum bisa diperiksa."); } };
    const perluPeriksa = load.data?.filter((x) => x.status === "periksa").length ?? 0;
    return (
        <Section id="ganti" title="Ganti nama di Accurate" subtitle="Nama lama dipakai sampai kemasan lama habis di semua gudang" actions={izin.includes(IZIN_PB.usul) ? <Button onClick={() => setUsul(true)}>Ajukan ganti nama…</Button> : undefined}>
            <div className="fi-sect-in grid gap-2">
                <span className="fi-btnrow" style={{ justifyContent: "space-between" }}><span className="fi-small">{otomatis ? "Otomatis menyala: rencana yang sudah disetujui dan lolos semua cek gudang dijalankan sendiri, 07.00 sampai 20.59." : "Otomatis mati: setiap ganti nama dijalankan lewat tombol."}</span>
                    {izin.includes(IZIN_PB.gantiNama) && <Button variant="tertiary" onClick={() => setAtur(true)}>{otomatis ? "Matikan otomatis…" : "Nyalakan otomatis…"}</Button>}</span>
                {perluPeriksa > 0 && <MessageStrip tone="neg" title={`${perluPeriksa} ganti nama perlu diperiksa.`}>Buka rinciannya dan cocokkan dengan Accurate.{otomatis ? " Yang otomatis berhenti sampai semuanya beres." : ""}</MessageStrip>}
                {galat && <MessageStrip tone="neg" title="Belum bisa diperiksa." onClose={() => setGalat("")}>{galat}</MessageStrip>}
            </div>
            <Tunggu load={load} ulang={ulang} label="Rencana ganti nama" />
            {load.data && <ResponsiveTable<BarisGanti> title="Ganti nama" rows={load.data} rowKey={(x) => String(x.id)} empty={{ title: "Belum ada rencana ganti nama" }}
                columns={[{ key: "nama", header: "Nama baru", cell: (x) => <><b>{x.namaBaru}</b><span className="fi-small" style={{ display: "block" }}>{x.itemNo}, sekarang {x.namaSekarang ?? "tidak ada di Accurate"}</span></> },
                    { key: "status", header: "Status", cell: (x) => <StatusBadge tone={NADA_G[x.status]}>{LABEL_GANTI[x.status]}</StatusBadge> }]}
                mobileItem={(x) => <ListItem nama={x.namaBaru} title={x.itemNo} meta={`Nama lama ${x.namaLama}`} badge={<StatusBadge tone={NADA_G[x.status]}>{LABEL_GANTI[x.status]}</StatusBadge>} />}
                rincian={{ nama: (x) => x.itemNo, isi: (x) => <RincianGanti key={`${x.id}-${x.status}-${versi}`} g={x} izin={izin} onBuka={(apa) => setBuka({ apa, g: x })} onPeriksa={() => periksa(x)} /> }} />}
            {usul && <DialogUsul onTutup={() => setUsul(false)} onSelesai={(t) => { setUsul(false); selesai(t); }} />}
            {atur && <ConfirmDialog open onClose={() => setAtur(false)} title={otomatis ? "Matikan ganti nama otomatis?" : "Nyalakan ganti nama otomatis?"} confirmLabel={otomatis ? "Matikan" : "Nyalakan"} factsAlign="start" reason={{ label: "Alasan", min: CATATAN_MIN }}
                facts={[["Akibat", otomatis ? "Rencana yang sudah siap menunggu dijalankan lewat tombol" : "Nama barang di Accurate diubah tanpa menunggu orang, hanya untuk rencana yang sudah disetujui dan semua cek gudangnya lolos. Berhenti sendiri bila ada satu yang perlu diperiksa"]]}
                onConfirm={async (alasan) => { await tindak("ganti_otomatis", { nyala: !otomatis, alasan }); setAtur(false); berubah(`Ganti nama otomatis ${otomatis ? "dimatikan" : "dinyalakan"}.`); }} />}
            {g && buka.apa === "cek" && <DialogCek g={g} onTutup={tutup} onSelesai={selesai} />}
            {g && buka.apa === "jalan" && <DialogJalan g={g} onTutup={tutup} onSelesai={selesai} />}
            {g && buka.apa !== "cek" && buka.apa !== "jalan" && <DialogPutus g={g} apa={buka.apa} onTutup={tutup} onSelesai={selesai} />}
        </Section>
    );
}

function RincianGanti({ g, izin, onBuka, onPeriksa }: { g: BarisGanti; izin: readonly string[]; onBuka: (apa: Buka["apa"]) => void; onPeriksa: () => void }) {
    const sah = izin.includes(IZIN_PB.sahkan), jalan = izin.includes(IZIN_PB.gantiNama), menunggu = g.status === "menunggu_stok";
    return (
        <div className="grid gap-3" style={{ padding: "8px 0" }}>
            <KeyValues align="start" items={[["Nama lama", g.namaLama], ["Alasan", g.alasan], ["Diajukan", `${g.dibuatNama}, ${waktuWita(g.dibuatPada)}`], ...(g.disahkanNama ? [["Disetujui", g.disahkanNama] as [string, string]] : []),
                ...(g.dijalankanNama ? [["Dijalankan", `${g.dijalankanNama}, ${waktuWita(g.dijalankanPada)}`] as [string, string]] : []), ...(g.hasil ? [["Hasil", g.hasil.pesan] as [string, string]] : []), ...(g.status === "periksa" && g.hasil?.jawaban ? [["Jawaban Accurate", g.hasil.jawaban] as [string, string]] : []), ...(g.catatan ? [["Catatan", g.catatan] as [string, string]] : [])]} />
            {g.cek.length > 0 && <div><b className="fi-small">Kemasan lama per gudang</b><ul className="fi-berkas">{g.cek.map((c) => <li key={c.gudang} className="fi-small"><span><b>{c.gudang}</b>: {c.sisa === 0 ? "habis" : `sisa ${c.sisa.toLocaleString("id-ID")}`}{!c.bersih && ", masih ada mutasi atau retur yang belum diterima"} · {c.nama}, {waktuWita(c.pada)}{c.catatan && ` · ${c.catatan}`}</span></li>)}</ul>
                {menunggu && g.terjual !== null && <span className="fi-small fi-muted">Terjual {g.terjual.toLocaleString("id-ID")} sejak pengecekan terakhir (semua kemasan). Ini hanya petunjuk kapan perlu dicek lagi.</span>}</div>}
            {menunggu && <StokSekarang id={g.id} />}
            <span className="fi-btnrow">
                {g.status === "usulan" && sah && <><Button variant="primary" onClick={() => onBuka("sah")}>Setujui…</Button><Button onClick={() => onBuka("ditolak")}>Tolak…</Button></>}
                {(menunggu || g.status === "periksa" || g.status === "selesai") && izin.includes(IZIN_PB.gudang) && <Button onClick={() => onBuka("cek")}>Catat cek gudang…</Button>}
                {menunggu && jalan && <Button variant="primary" onClick={() => onBuka("jalan")}>Ganti nama di Accurate…</Button>}
                {(g.status === "periksa" || g.status === "dijalankan") && jalan && <Button onClick={onPeriksa}>Periksa lagi</Button>}
                {g.status === "periksa" && sah && <Button onClick={() => onBuka("selesai")}>Tandai sudah beres…</Button>}
                {(menunggu || g.status === "periksa") && sah && <Button variant="tertiary" onClick={() => onBuka("batal")}>Batalkan…</Button>}
            </span>
        </div>
    );
}
const useKeadaan = (id: number) => useLoad(useCallback(() => baca(`${URL_PB}?keadaan=${id}`, (j) => j as unknown as Keadaan, "Stok Accurate gagal dibaca."), [id]));
function StokSekarang({ id }: { id: number }) {
    const [load, ulang] = useKeadaan(id), k = load.data;
    if (!k) return load.status === "galat" ? <MessageStrip tone="warn" title="Stok Accurate belum terbaca.">{load.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></MessageStrip> : <Skeleton rows={2} label="Membaca stok dari Accurate" />;
    return (
        <MessageStrip tone={k.siap ? "pos" : "info"} title={k.siap ? "Siap diganti." : "Belum bisa diganti:"}>{k.siap ? "Semua gudang sudah dicek dan kemasan lama habis." : `${k.kurang.join("; ")}.`} Stok sekarang (semua kemasan): {k.stok === null ? "tidak terbaca" : k.stok.length ? k.stok.map((s) => `${s.gudang} ${s.jumlah.toLocaleString("id-ID")}`).join(", ") : "kosong di semua gudang"}.</MessageStrip>
    );
}

function DialogUsul({ onTutup, onSelesai }: { onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [barang, setBarang] = useState<PilihanBarang | null>(null), [nama, setNama] = useState("");
    return (
        <ConfirmDialog open onClose={onTutup} title="Ajukan ganti nama barang" confirmLabel="Ajukan" confirmDisabled={!barang ? "Pilih barangnya dulu" : nama.trim().length < 5 ? "Isi nama barunya" : undefined} factsAlign="start" reason={{ label: "Alasan", min: CATATAN_MIN }}
            facts={[["Sesudah ini", "Admin Master menyetujui, gudang mengecek sisa kemasan lama, baru namanya diganti di Accurate"]]}
            onConfirm={async (alasan) => { await tindak("ganti_usul", { itemNo: barang!.no, namaBaru: nama, alasan }); onSelesai(`Ganti nama ${barang!.no} diajukan.`); }}>
            <PilihBarang nilai={barang} onUbah={(b) => { setBarang(b); if (b && !nama) setNama(b.nama); }} />
            <FormField label="Nama baru" required help={`Paling banyak ${NAMA_MAKS} huruf. Ukuran harus tetap sama; ukuran lain berarti barang lain.`}>{(a) => <input {...a} className="fi-input" maxLength={NAMA_MAKS} value={nama} onChange={(e) => setNama(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}
const PUTUSAN = {
    sah: ["Setujui ganti nama ini?", "Setujui", "Nama baru dipakai sesudah gudang memastikan kemasan lama habis. Belum ada yang berubah di Accurate sekarang", "Disetujui"],
    ditolak: ["Tolak ganti nama ini?", "Tolak", "Nama barang tidak berubah", "Ditolak"],
    batal: ["Batalkan rencana ini?", "Batalkan", "Rencananya ditutup. Nama di Accurate dibiarkan seperti sekarang", "Dibatalkan"],
    selesai: ["Tandai sudah beres?", "Tandai beres", "Nama di Accurate dibaca dulu; rencananya hanya ditutup bila sudah nama baru. Pastikan kolom lainnya juga sudah benar", "Ditandai beres"],
} as const;
function DialogPutus({ g, apa, onTutup, onSelesai }: { g: BarisGanti; apa: keyof typeof PUTUSAN; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [judul, tombol, akibat, kabar] = PUTUSAN[apa];
    return <ConfirmDialog open onClose={onTutup} title={judul} confirmLabel={tombol} cancelLabel="Kembali" factsAlign="start" reason={apa === "sah" ? undefined : { label: "Alasan", min: CATATAN_MIN }}
        facts={[["Barang", g.itemNo], ["Nama lama", g.namaLama], ["Nama baru", g.namaBaru], ...(g.hasil?.beda.length ? [["Kolom yang ikut berubah", g.hasil.beda.join(", ")] as [string, string]] : []), ["Akibat", akibat]]}
        onConfirm={async (catatan) => { await tindak("ganti_putus", { id: g.id, keputusan: apa, catatan }); onSelesai(`${g.itemNo}: ${kabar.toLowerCase()}.`); }} />;
}
function DialogCek({ g, onTutup, onSelesai }: { g: BarisGanti; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [load] = useKeadaan(g.id), [gudang, setGudang] = useState(""), [sisa, setSisa] = useState(""), [bersih, setBersih] = useState(false), n = angkaIsian(sisa);
    const pilihan = [...new Set([...(load.data?.stok ?? []).map((s) => s.gudang), ...g.cek.map((c) => c.gudang)])].filter((x) => !RE_TRANSIT.test(x)), idDaftar = `gudang-${g.id}`;
    return (
        <ConfirmDialog open onClose={onTutup} title="Catat cek kemasan lama" confirmLabel="Simpan" confirmDisabled={!gudang.trim() ? "Isi gudangnya" : n === null || n < 0 ? "Isi jumlah kemasan lama, 0 bila habis" : undefined} factsAlign="start"
            facts={[["Yang dihitung", `Hanya kemasan bernama lama: ${g.namaLama}`], ["Berlaku", `${UMUR_CEK_HARI} hari, sesudah itu harus dicek lagi`]]}
            onConfirm={async () => { await tindak("ganti_cek", { id: g.id, gudang, sisa: n, bersih, catatan: "" }); onSelesai(`Cek ${gudang} tersimpan.`); }}>
            <FormField label="Gudang" required help={load.status === "memuat" ? "Membaca gudang yang masih berisi…" : undefined}>{(a) => <><input {...a} list={idDaftar} autoComplete="off" className="fi-input" value={gudang} onChange={(e) => setGudang(e.target.value)} /><datalist id={idDaftar}>{pilihan.map((x) => <option key={x} value={x} />)}</datalist></>}</FormField>
            <FormField label="Sisa kemasan lama (satuan terkecil)" required>{(a) => <input {...a} inputMode="decimal" className="fi-input" value={sisa} onChange={(e) => setSisa(e.target.value)} />}</FormField>
            <label className="fi-check"><input type="checkbox" checked={bersih} onChange={(e) => setBersih(e.target.checked)} />Tidak ada mutasi atau retur kemasan lama yang belum diterima</label>
        </ConfirmDialog>
    );
}
function DialogJalan({ g, onTutup, onSelesai }: { g: BarisGanti; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [load] = useKeadaan(g.id), k = load.data;
    return (
        <ConfirmDialog open onClose={onTutup} title="Ganti nama barang di Accurate?" confirmLabel="Ganti nama" factsAlign="start" confirmDisabled={k ? k.siap ? undefined : `Belum bisa: ${k.kurang.join("; ")}` : load.status === "galat" ? load.error : "Membaca Accurate"}
            facts={[["Barang", g.itemNo], ["Nama di Accurate sekarang", k?.namaSekarang ?? "Belum terbaca"], ["Nama baru", g.namaBaru], ["Akibat", "Nama berubah untuk semua orang di Accurate dan AccAPI, termasuk saat faktur lama dicetak ulang. Kode barang, harga, dan stok tidak berubah"]]}
            onConfirm={async () => { const h = await tindak("ganti_jalankan", { id: g.id }); onSelesai(`${g.itemNo}: ${h.pesan}`); }} />
    );
}
