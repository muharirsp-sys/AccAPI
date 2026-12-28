/*
 * Tujuan: Tutup Buku, bagian Penutupan (owner Q578-Q585): syarat yang belum beres dan penanggung jawabnya, pengecualian beserta risikonya, lalu pengajuan, pengesahan, dan pembukaan kembali satu masa.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=masa, POST syarat|ajukan|putuskan|buka, GET /api/tutup-buku/unduh, ./bersama. Main Functions: Penutupan (default), Syarat, FormSyarat. Side Effects: HTTP, unduh berkas.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { BAGIAN_BUKU, BULAN, HASIL_SYARAT, LABEL_EVENT, STATUS_MASA } from "@/lib/buku/aturan";
import type { isiMasa } from "@/lib/buku/lihat";
import type { BarisSyarat } from "@/lib/buku/syarat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { Baris, IsianPanjang, angka, tindak, uang, useBuku, type Bagian, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiMasa>> & { hak: Hak; hariIni: string };
type Dialog = { jenis: "syarat"; s: BarisSyarat; hasil: "selesai" | "dikecualikan" } | { jenis: "cabut"; s: BarisSyarat } | { jenis: "ajukan" | "sahkan" | "tolak" | "buka" };
export default function Penutupan({ masa, kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useBuku<Isi>({ bagian: "masa", masa }), d = load.data, [di, setDi] = useState<Dialog | null>(null), [semua, setSemua] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Penutupan" />;
    const { kini, hak } = d, belum = d.syarat.filter((s) => s.hasil === "belum" || s.hasil === "belum_terbaca"), kecuali = d.syarat.filter((s) => s.hasil === "dikecualikan"), beres = d.syarat.filter((s) => s.hasil === "beres"), satu = BULAN.test(masa), sisa = d.bulan.filter((b) => b.status !== "ditutup"), terakhir = d.riwayat[0], tutup = () => setDi(null), selesai = (t: string) => { tutup(); ulang(); kabar(t); };
    const tahan = !kini.berakhir ? `${kini.nama} belum berakhir` : satu && belum.length ? `${belum.length} syarat belum beres` : sisa.length ? `${sisa.length} bulan belum ditutup` : "", sendiri = kini.status === "diajukan" && terakhir?.olehId === hak.id, terbuka = kini.status === "terbuka";
    const kalimat = kini.status === "ditutup" ? `Disahkan ${kini.oleh}, ${waktuWita(kini.pada)}.` : kini.status === "diajukan" ? `Diajukan ${kini.oleh}, ${waktuWita(kini.pada)}. Menunggu yang berwenang mengesahkan.` : satu ? `${beres.length + kecuali.length} dari ${d.syarat.length} syarat beres${kecuali.length ? `, ${kecuali.length} di antaranya dikecualikan` : ""}.` : sisa.length ? `${d.bulan.length - sisa.length} dari ${d.bulan.length} bulan sudah ditutup.` : "Semua bulannya sudah ditutup.";
    const syarat = (rows: BarisSyarat[]) => <ul style={POLOS}>{rows.map((s) => <Syarat key={s.kunci} s={s} ubah={hak.catat && terbuka} masa={masa} buka={buka} pilih={setDi} />)}</ul>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Penutupan" />
            <Section title={kini.nama} subtitle={kalimat} actions={<StatusBadge tone={STATUS_MASA[kini.status].tone}>{STATUS_MASA[kini.status].label}</StatusBadge>}>
                <div className="fi-sect-in">
                    {terakhir && (terakhir.jenis === "tolak" || terakhir.jenis === "buka") && <MessageStrip tone="warn" title={terakhir.jenis === "tolak" ? "Dikembalikan untuk dibetulkan." : "Dibuka kembali."}>{terakhir.alasan} ({terakhir.olehNama}, {waktuWita(terakhir.pada)})</MessageStrip>}
                    {d.ubahan.n > 0 && <MessageStrip tone="warn" title={`${angka(d.ubahan.n)} jurnal berubah sesudah ditutup.`}>Nilainya bergeser {uang(d.ubahan.nilai)}.{satu && <> <Button variant="tertiary" onClick={() => buka({ bagian: "ubahan" })}>Lihat perubahannya</Button></>}</MessageStrip>}
                    <span className="fi-btnrow">
                        {hak.catat && terbuka && <Button variant="primary" disabled={Boolean(tahan)} disabledReason={tahan || undefined} onClick={() => setDi({ jenis: "ajukan" })}>Ajukan penutupan</Button>}
                        {hak.setuju && kini.status === "diajukan" && <><Button variant="primary" onClick={() => setDi({ jenis: "sahkan" })}>Sahkan dan tutup</Button><Button onClick={() => setDi({ jenis: "tolak" })}>Kembalikan</Button></>}
                        {hak.setuju && kini.status === "ditutup" && <Button onClick={() => setDi({ jenis: "buka" })}>Buka kembali</Button>}
                        {satu && <a className="fi-btn fi-btn--secondary" href={`/api/tutup-buku/unduh?bulan=${masa}`} download>Unduh berkas Excel</a>}
                    </span>
                    {hak.catat && terbuka && tahan && <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum bisa diajukan: {tahan.charAt(0).toLowerCase() + tahan.slice(1)}.</p>}
                    <p className="fi-small fi-muted" style={{ margin: 0 }}>Jurnal Accurate dibaca {d.dibaca.jurnal ? waktuWita(d.dibaca.jurnal) : "belum pernah"}, saldo akun {d.dibaca.saldo ? waktuWita(d.dibaca.saldo) : "belum pernah"}.</p>
                </div>
            </Section>
            {!satu && <Section title="Bulan di dalamnya"><ul style={POLOS}>{d.bulan.map((b) => <Baris key={b.masa} judul={b.nama} ket={b.status === "ditutup" ? `Disahkan ${b.oleh}, ${waktuWita(b.pada)}` : undefined} lencana={<StatusBadge tone={STATUS_MASA[b.status].tone}>{STATUS_MASA[b.status].label}</StatusBadge>}><span className="fi-btnrow"><Button variant="tertiary" onClick={() => buka({ bagian: "masa", masa: b.masa })}>Buka {b.nama}</Button></span></Baris>)}</ul></Section>}
            {belum.length > 0 && <Section title="Belum beres" subtitle={`${angka(belum.length)} syarat`}>{syarat(belum)}</Section>}
            {kecuali.length > 0 && <Section title="Dikecualikan" subtitle="Ditutup dengan catatan, bukan dianggap beres">{syarat(kecuali)}</Section>}
            {beres.length > 0 && <Section title="Sudah beres" subtitle={`${angka(beres.length)} syarat`} actions={<Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua(!semua)}>{semua ? "Sembunyikan" : "Tampilkan"}</Button>}>{semua && syarat(beres)}</Section>}
            {d.riwayat.length > 0 && <Section title="Riwayat"><div className="fi-sect-in"><DaftarNilai items={d.riwayat.map((e) => ({ key: e.pada + e.jenis, nama: LABEL_EVENT[e.jenis], ket: `${e.olehNama}${e.alasan ? `: ${e.alasan}` : ""}`, ketNilai: waktuWita(e.pada) }))} /></div></Section>}
            {di?.jenis === "syarat" && <FormSyarat s={di.s} hasil={di.hasil} bulan={masa} hariIni={d.hariIni} jaga={jaga} onTutup={tutup} onJadi={() => selesai(di.hasil === "selesai" ? "Syarat dinyatakan selesai." : "Pengecualian tersimpan.")} />}
            {di?.jenis === "cabut" && <ConfirmDialog open onClose={tutup} title="Cabut pernyataan ini?" description={di.s.nama} reason={{ label: "Alasan mencabut" }} confirmLabel="Cabut" tone="negative" onConfirm={async (penjelasan) => { await tindak("syarat", { id: crypto.randomUUID(), bulan: masa, syarat: di.s.kunci, hasil: "dicabut", penjelasan }); selesai("Pernyataannya dicabut."); }} />}
            {di?.jenis === "ajukan" && <ConfirmDialog open onClose={tutup} title={`Ajukan penutupan ${kini.nama}?`} description="Syaratnya tidak bisa diubah selama menunggu pengesahan." factsAlign="start" facts={kecuali.length ? [["Dikecualikan", kecuali.map((s) => s.nama).join("; ")]] : undefined} confirmLabel="Ajukan" onConfirm={async () => { await tindak("ajukan", { id: crypto.randomUUID(), masa, sidik: d.sidik }); selesai(`${kini.nama} diajukan untuk ditutup.`); }} />}
            {(di?.jenis === "sahkan" || di?.jenis === "tolak") && (() => { const setuju = di.jenis === "sahkan"; return <ConfirmDialog open onClose={tutup} title={setuju ? `Sahkan penutupan ${kini.nama}?` : `Kembalikan pengajuan ${kini.nama}?`} description={setuju ? "Saldo akhirnya disimpan. Jurnal yang berubah di Accurate sesudah ini ditandai." : undefined} factsAlign="start" facts={setuju ? kecuali.map((s) => [s.nama, `${s.pernyataan?.penjelasan ?? ""} Risiko: ${s.pernyataan?.risiko ?? "-"}`]) : undefined}
                reason={!setuju ? { label: "Yang harus dibetulkan" } : sendiri ? { label: "Alasan mengesahkan pengajuan Anda sendiri" } : undefined} confirmLabel={setuju ? "Sahkan dan tutup" : "Kembalikan"} cancelLabel="Batal" tone={setuju ? "primary" : "negative"} onConfirm={async (alasan) => { await tindak("putuskan", { id: crypto.randomUUID(), ajuan: kini.ajuan, masa, setuju, alasan }); selesai(setuju ? `${kini.nama} sudah ditutup.` : "Pengajuan dikembalikan."); }} />; })()}
            {di?.jenis === "buka" && <ConfirmDialog open onClose={tutup} title={`Buka kembali ${kini.nama}?`} description="Syaratnya diperiksa dan disahkan lagi sebelum ditutup." reason={{ label: "Alasan membuka kembali" }} confirmLabel="Buka kembali" tone="negative" onConfirm={async (alasan) => { await tindak("buka", { id: crypto.randomUUID(), masa, alasan }); selesai(`${kini.nama} dibuka kembali.`); }} />}
        </div>
    );
}
function Syarat({ s, ubah, masa, buka, pilih }: { s: BarisSyarat; ubah: boolean; masa: string; buka: Dasar["buka"]; pilih: (d: Dialog) => void }) {
    const [rinci, setRinci] = useState(false), k = s.keadaan, p = s.pernyataan, n = k?.jumlah ?? 0, h = HASIL_SYARAT[s.hasil], belum = s.hasil === "belum" || s.hasil === "belum_terbaca", bagian = `${BAGIAN_BUKU[s.bagian]}${s.pic ? `, ${s.pic}` : ""}`;
    return (
        <Baris judul={s.nama} ket={belum ? `${bagian}. ${s.lewat ? "Lewat batas" : "Paling lambat"} ${tanggalWita(s.batas)}` : bagian} lencana={<StatusBadge tone={s.lewat ? "neg" : belum && s.hasil === "belum" ? "warn" : h.tone}>{s.lewat ? "Lewat batas" : h.label}</StatusBadge>}>
            {(n > 0 || k?.ket) && <p style={{ margin: 0 }}>{n > 0 && <>{angka(n)} {s.satuan}{k!.nilai ? `, ${uang(k!.nilai)}` : ""}. </>}{k?.ket && <span className="fi-muted">{k.ket}</span>}</p>}
            {p && <KeyValues align="start" items={[[p.hasil === "selesai" ? "Keterangan" : "Alasan dikecualikan", p.penjelasan], ...(p.risiko ? [["Risiko", p.risiko] as [string, string]] : []), ...(p.nilai !== null ? [["Nilai", uang(p.nilai)] as [string, string]] : []), ...(p.bukti ? [["Bukti", p.bukti] as [string, string]] : []), ...(p.target ? [["Diselesaikan", `${p.pic}, ${tanggalWita(p.target)}`] as [string, string]] : []), ["Dicatat", `${p.olehNama}, ${waktuWita(p.pada)}`], ...(p.hasil === "dikecualikan" && belum ? [["Tidak berlaku lagi", "Isinya berubah sesudah dikecualikan"] as [string, string]] : [])]} />}
            {rinci && k && <DaftarNilai label={`Rincian ${s.nama}`} items={[...k.rinci.map((r, i) => ({ key: String(i), nama: r.nama, ket: r.ket || undefined, nilai: r.nilai === null ? undefined : uang(r.nilai) })), ...(n > k.rinci.length ? [{ key: "lagi", nama: `${angka(n - k.rinci.length)} ${s.satuan} lagi ada di berkas Excel` }] : [])]} />}
            <span className="fi-btnrow">
                {k && k.rinci.length > 0 && <Button variant="tertiary" aria-expanded={rinci} onClick={() => setRinci(!rinci)}>{rinci ? "Sembunyikan rincian" : "Lihat rincian"}</Button>}
                {belum && s.buka && <Button onClick={() => buka({ bagian: s.buka as Bagian, masa })}>{s.buka === "cocok" ? "Cocokkan" : s.buka === "akun" ? "Buka akun" : "Periksa jurnal"}</Button>}
                {belum && s.tautan && <Link className="fi-btn fi-btn--secondary" href={s.tautan}>Kerjakan</Link>}
                {ubah && !k && belum && <Button onClick={() => pilih({ jenis: "syarat", s, hasil: "selesai" })}>Nyatakan selesai</Button>}
                {ubah && belum && <Button variant="tertiary" onClick={() => pilih({ jenis: "syarat", s, hasil: "dikecualikan" })}>Kecualikan</Button>}
                {ubah && p && !belum && <Button variant="tertiary" onClick={() => pilih({ jenis: "cabut", s })}>Cabut</Button>}
            </span>
        </Baris>
    );
}
function FormSyarat({ s, hasil, bulan, hariIni, jaga, onTutup, onJadi }: { s: BarisSyarat; hasil: "selesai" | "dikecualikan"; bulan: string; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const semula = { penjelasan: "", risiko: "", bukti: "", pic: s.pic, target: "", nilai: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), kecuali = hasil === "dikecualikan", n = f.nilai.trim() ? angkaIsian(f.nilai) : null, salah = Boolean(f.nilai.trim()) && n === null;
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={kecuali ? "Kecualikan syarat ini?" : "Nyatakan selesai?"} description={s.nama} facts={kecuali && s.keadaan?.jumlah ? [["Yang belum beres", `${angka(s.keadaan.jumlah)} ${s.satuan}`]] : undefined} confirmLabel={kecuali ? "Simpan pengecualian" : "Nyatakan selesai"}
            confirmDisabled={!f.penjelasan.trim() ? (kecuali ? "Tulis alasannya" : "Tulis yang sudah dikerjakan") : kecuali && !f.risiko.trim() ? "Tulis risikonya" : kecuali && !f.pic.trim() ? "Isi penanggung jawabnya" : kecuali && (!f.target || f.target < hariIni) ? "Pilih target selesai mulai hari ini" : salah ? "Nilainya belum benar" : undefined}
            onConfirm={async () => { await tindak("syarat", { id, bulan, syarat: s.kunci, hasil, sidik: s.keadaan?.sidik ?? "", ...f, nilai: n, target: f.target || null }); onJadi(); }}>
            <IsianPanjang label={kecuali ? "Alasan" : "Yang sudah dikerjakan"} required nilai={f.penjelasan} onUbah={(penjelasan) => setF({ ...f, penjelasan })} help={kecuali ? "Bila isinya berubah lagi, pengecualian ini tidak berlaku." : undefined} />
            {kecuali && <IsianPanjang label="Risiko kalau tetap ditutup" required nilai={f.risiko} onUbah={(risiko) => setF({ ...f, risiko })} />}
            {kecuali && <Isian>
                <FormField label="Penanggung jawab" required>{(a) => <input {...a} className="fi-input" maxLength={80} value={f.pic} onChange={(e) => setF({ ...f, pic: e.target.value })} />}</FormField>
                <FormField label="Target selesai" required>{(a) => <input {...a} type="date" min={hariIni} className="fi-input" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />}</FormField>
                <IsianRupiah label="Nilai yang terpengaruh" nilai={f.nilai} onUbah={(nilai) => setF({ ...f, nilai })} help="Boleh dikosongkan." error={salah ? "Isi angka yang benar" : undefined} />
            </Isian>}
            <FormField label="Bukti" help="Nomor dokumen atau tempat berkasnya. Boleh dikosongkan.">{(a) => <input {...a} className="fi-input" maxLength={500} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
