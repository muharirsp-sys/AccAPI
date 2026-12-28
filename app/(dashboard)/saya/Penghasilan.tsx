/*
 * Tujuan: Penghasilan di Halaman Saya (owner Q381, Q382, Q400, Q401): slip gaji beserta bedanya dengan sebelumnya, pertanyaan atas slip, dan perkembangan insentif beserta yang masih kurang. Hanya milik akun yang membuka.
 * Caller: ./Saya. Dependensi: GET ?bagian=penghasilan, POST tanyaSlip /api/saya, ../gaji/Slip. Main Functions: Penghasilan (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { BedaLalu, Slip } from "@/app/(dashboard)/gaji/Slip";
import { Catatan, Pilih, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, DaftarNilai, EmptyState, MessageStrip, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { STATUS_HAK, namaBulan, type StatusHak } from "@/lib/gaji/aturan";
import type { isiPenghasilan } from "@/lib/gaji/saya";
import type { isiSaya } from "@/lib/hr/saya";
import { tanggalWita, waktuWita } from "@/lib/tampil";

type Isi = Awaited<ReturnType<typeof isiPenghasilan>>;
type SatuSlip = Isi["slip"][number];
type Lama = Extract<Awaited<ReturnType<typeof isiSaya>>, { saldo: unknown }>["insentif"];
const NADA: Record<StatusHak, Tone> = { sementara: "neu", dukungan: "warn", tutup: "neu", periksa: "info", setuju: "info", siap: "pos", dibayar: "pos", koreksi: "warn", tidak: "neu" };
/** Yang dibaca karyawan: keadaan pembayarannya, bukan urusan pemeriksaannya. */
const KATA: Record<StatusHak, string> = { ...STATUS_HAK, tutup: "Menunggu akhir bulan", koreksi: "Sedang dicocokkan", setuju: "Masuk gaji berikutnya", siap: "Masuk gaji berikutnya" };
const BELUM = { belum: "belum dibayar", tunggakan: "tertunggak" } as const;
const bayar = (s: SatuSlip) => (s.status === "gagal" ? "Pembayarannya belum berhasil dan sedang diurus" : s.dibayarPada ? `Dibayar ${tanggalWita(s.dibayarPada)}` : `Dijadwalkan dibayar ${tanggalWita(s.bayar)}`);
export default function Penghasilan({ lama, jaga, kirim, onSelesai }: { lama: Lama; jaga: Jaga; kirim: Kirim; onSelesai: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/saya?bagian=penghasilan", (j) => j as unknown as Isi, "Penghasilan Anda gagal dimuat."), []), { pertahankan: true }), d = load.data, [pilih, setPilih] = useState(""), [tanya, setTanya] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Penghasilan" />;
    const s = d.slip.find((x) => x.periodeId === pilih) ?? d.slip[0], bulan = (x: Lama[number]) => namaBulan(`${x.tahun}-${String(x.bulan).padStart(2, "0")}`), sebelumnya = lama.filter((x) => !d.insentif.some((b) => !b.gagal && b.nama === bulan(x) && b.rows.some((r) => r.principle === x.principal)));
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Penghasilan" />
            {!s ? <Section title="Slip gaji"><EmptyState title="Belum ada slip" message="Slip tampil di sini sesudah gaji Anda dinyatakan siap dibayarkan." /></Section> : <>
                <Section title={`Slip gaji ${s.nama}`} subtitle={bayar(s)} actions={<Button onClick={() => setTanya(true)}>Tanyakan slip ini</Button>}>
                    {d.slip.length > 1 && <div className="fi-sect-in" style={{ maxWidth: 360 }}><Pilih label="Bulan" isi={d.slip.map((x) => [x.periodeId, x.nama] as const)} nilai={s.periodeId} onUbah={setPilih} /></div>}
                    <Slip s={s} />
                    {s.lalu && <div style={{ borderTop: "1px solid var(--line)" }}><BedaLalu lalu={s.lalu} kini={s.bersih} /></div>}
                </Section>
                {s.tanya.length > 0 && <Section title="Pertanyaan Anda"><ul style={POLOS}>{s.tanya.map((t) => <Baris key={t.id} judul={t.tanya} ket={`${waktuWita(t.pada)} WITA`} lencana={t.jawab ? undefined : <StatusBadge tone="neu">Menunggu jawaban</StatusBadge>}>{t.jawab && <Catatan>{t.jawabNama}: {t.jawab}</Catatan>}</Baris>)}</ul></Section>}
            </>}
            {d.insentif.map((b) => (
                <Section key={b.nama} title={`Insentif ${b.nama}`} subtitle={b.sisaHari ? `Masih berjalan, sisa ${angka(b.sisaHari)} hari kerja` : undefined}>
                    {b.gagal ? <div className="fi-sect-in"><MessageStrip tone="warn" title="Belum bisa dihitung.">Ketentuan insentif gagal dibaca. Coba lagi nanti.</MessageStrip></div>
                        : <ul style={POLOS}>{b.rows.map((r) => <Baris key={`${r.kode}${r.principle}`} judul={r.principle === "-" ? "Insentif tim" : r.principle} ket={[r.nilai && `Dipotong PPh ${uang(r.pph)}, diterima ${uang(r.nilai - r.pph)}`, r.dibayar !== null && r.dibayar !== r.nilai && `Yang sudah dibayar ${uang(r.dibayar)} sebelum PPh`, r.dibagi && "Bagian Anda, karena salesnya berganti di bulan itu"].filter(Boolean).join(". ") || undefined} lencana={<span className="fi-btnrow"><b className="fi-tnum">{uang(r.nilai)}</b><StatusBadge tone={NADA[r.status]}>{KATA[r.status]}</StatusBadge></span>}>
                            {r.syarat.length > 0 && <DaftarNilai label={`Yang masih kurang, ${r.principle}`} items={r.syarat.map((x) => { const t = (n: number) => (x.satuan === "rupiah" ? uang(n) : angka(Math.round(n * 100) / 100)); return { key: x.nama, nama: x.nama, ket: `${t(x.capai)} dari ${t(x.perlu)}`, nilai: x.kurang ? `Kurang ${t(x.kurang)}` : "Cukup", nada: x.kurang ? undefined : "pos" as const }; })} />}
                        </Baris>)}</ul>}
                </Section>))}
            {sebelumnya.length > 0 && <Section title="Insentif sebelumnya" subtitle="Nilai sebelum PPh"><div className="fi-sect-in"><DaftarNilai label="Insentif sebelumnya" items={sebelumnya.map((x, i) => ({ key: `${x.tahun}${x.bulan}${x.principal}${i}`, nama: x.principal === "-" ? "Insentif tim" : x.principal, ket: `${bulan(x)}, ${x.status === "lunas" ? `dibayar${x.dibayar ? ` ${tanggalWita(x.dibayar)}` : ""}` : BELUM[x.status]}`, nilai: uang(x.nilai) }))} /></div></Section>}
            {tanya && s && <FormTanya s={s} jaga={jaga} kirim={kirim} onTutup={() => setTanya(false)} onJadi={(t) => { setTanya(false); ulang(); onSelesai(t); }} />}
        </div>
    );
}
function FormTanya({ s, jaga, kirim, onTutup, onJadi }: { s: SatuSlip; jaga: Jaga; kirim: Kirim; onTutup: () => void; onJadi: (t: string) => void }) {
    const [t, setT] = useState(""), [id] = useState(uuid);
    return <DialogIsian jaga={jaga} terisi={t !== ""} open onClose={onTutup} title={`Tanyakan slip ${s.nama}`} description="Dibaca dan dijawab petugas gaji. Jawabannya tampil di bawah slip ini." confirmLabel="Kirim pertanyaan" confirmDisabled={t.trim() ? undefined : "Tulis pertanyaannya"} onConfirm={async () => { await kirim("tanyaSlip", { id, periodeId: s.periodeId, tanya: t }); onJadi("Pertanyaan Anda sudah terkirim."); }}><IsianPanjang label="Pertanyaan" required baris={3} maks={500} help="Sebutkan baris mana yang ingin ditanyakan." nilai={t} onUbah={setT} /></DialogIsian>;
}
