/*
 * Tujuan: Penilaian di Halaman Saya (owner Q391, Q393): angka bulan berjalan beserta asalnya, penilaian yang sudah dikirim, tanggapan, dan keberatan per ukuran; bagi atasan, penilaian dan kemampuan timnya.
 * Caller: ./Saya. Dependensi: GET ?bagian=kinerja|nilai, POST tanggapi|keberatan /api/saya; ../penilaian/{Daftar,Rinci} dan ../pelatihan/Kemampuan untuk tim. Main Functions: Kinerja (default), TimKinerja. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, uuid, type Kirim } from "@/app/(dashboard)/karyawan/bersama";
import Kemampuan from "@/app/(dashboard)/pelatihan/Kemampuan";
import Daftar from "@/app/(dashboard)/penilaian/Daftar";
import Rinci from "@/app/(dashboard)/penilaian/Rinci";
import { Alinea, DaftarButir, DaftarKeberatan, LencanaNilai, angka, besar, type IsiRinci } from "@/app/(dashboard)/penilaian/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, Section, StatusBadge } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { namaMasa, selisihButir } from "@/lib/kinerja/aturan";
import type { kinerjaSaya } from "@/lib/kinerja/db";
import { tanggalWita } from "@/lib/tampil";

type Isi = Awaited<ReturnType<typeof kinerjaSaya>> & { hariIni: string };
type Alat = { jaga: Jaga; kirim: Kirim; onSelesai: (t: string) => void };
export default function Kinerja({ jaga, kirim, onSelesai, onBelajar }: Alat & { onBelajar: (materiId: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/saya?bagian=kinerja", (j) => j as unknown as Isi, "Penilaian Anda gagal dimuat."), []), { pertahankan: true }), d = load.data, [buka, setBuka] = useState("");
    if (buka) return <Satu id={buka} jaga={jaga} kirim={kirim} onKembali={() => { setBuka(""); ulang(); }} onSelesai={onSelesai} />;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Penilaian" />;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Penilaian" />
            <Section title={`Sejauh ini, ${d.namaBulan}`} subtitle={d.adaSusunan ? d.sisaHari ? `Sisa ${angka(d.sisaHari)} hari kerja sesudah hari ini` : "Hari kerja terakhir bulan ini" : undefined}>
                {!d.adaSusunan ? <EmptyState title="Ukuran penilaian jabatan Anda belum ditetapkan" message="Tampil di sini sesudah disahkan, lengkap dengan target dan bobotnya." /> : <DaftarButir butir={d.butir} aksi={(b) => <Kejar b={b as Berjalan} onBelajar={onBelajar} />} />}
            </Section>
            <Section title="Penilaian saya">{!d.nilai.length ? <EmptyState title="Belum ada penilaian" message="Penilaian tampil di sini sesudah dikirim penilai Anda." /> : <ul style={POLOS}>{d.nilai.map((n) => { const tunggu = n.status === "dikirim" && !n.ditanggapiPada; return (
                <Baris key={n.id} judul={n.namaMasa} ket={`Nilai ${angka(n.nilai)}`} lencana={tunggu ? <StatusBadge tone="warn">Menunggu tanggapan Anda</StatusBadge> : <LencanaNilai status={n.status} ditanggapi />}><span className="fi-btnrow fi-btnrow--teks"><Button variant={tunggu ? "secondary" : "tertiary"} aria-label={`Buka penilaian ${n.namaMasa}`} onClick={() => setBuka(n.id)}>{tunggu ? "Baca dan tanggapi" : "Buka"}</Button></span></Baris>); })}</ul>}</Section>
        </div>
    );
}
type Berjalan = Isi["butir"][number];
/** Selisihnya dari target dan materi yang membantu mengejarnya (Q391, Q392). */
function Kejar({ b, onBelajar }: { b: Berjalan; onBelajar: (materiId: string) => void }) {
    const s = selisihButir(b);
    if (s === null) return null;
    return <><span>{s ? `${b.arah === "naik" ? "Kurang" : "Lebih"} ${besar(s, b.satuan)} dari target.` : "Target sudah tercapai."}</span>{s > 0 && b.bantu && <span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Pelajari ${b.bantu.judul}`} onClick={() => onBelajar(b.bantu!.id)}>{b.bantu.lulus ? "Baca lagi" : "Pelajari"} {b.bantu.judul}</Button></span>}</>;
}
type Butir = IsiRinci["nilai"]["butir"][number];
function Satu({ id, jaga, kirim, onKembali, onSelesai }: Alat & { id: string; onKembali: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/saya?bagian=nilai&id=${id}`, (j) => j as unknown as IsiRinci, "Penilaian ini gagal dimuat."), [id]), { pertahankan: true }), d = load.data, n = d?.nilai, [di, setDi] = useState<Butir | "tanggap" | null>(null), jadi = (t: string) => { setDi(null); onSelesai(t); ulang(); }, form = { jaga, kirim, onTutup: () => setDi(null), onJadi: jadi };
    const terbuka = n?.status === "dikirim", tunggu = new Set(d?.keberatan.filter((k) => k.jawab === null).map((k) => k.butir));
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke penilaian saya</Button></span>
            <Tunggu load={load} ulang={ulang} label="Penilaian" />
            {d && n && <>
                <Section title={`Penilaian ${n.namaMasa}`} subtitle={n.jabatan} actions={<LencanaNilai status={n.status} ditanggapi={Boolean(n.ditanggapiPada)} />}><div className="fi-sect-in" style={{ gap: 12 }}>
                    <KeyValues align="start" items={[["Nilai", <b key="n">{angka(n.nilai)} dari 100</b>], ...(n.terhitung < 100 ? [["Bobot yang terhitung", `${n.terhitung} dari 100`] as [string, string]] : []), ["Penilai", n.penilai || n.dikirimNama], ["Dikirim", tanggalWita(n.dikirimPada)]]} />
                    <Alinea judul="Hasil" isi={n.hasil} /><Alinea judul="Hambatan" isi={n.hambatan} /><Alinea judul="Dukungan perusahaan" isi={n.dukungan} />
                    {n.ditanggapiPada && <Alinea judul="Tanggapan Anda" isi={n.tanggapan || "Sudah dibaca, tanpa catatan."} />}
                    {terbuka && <span className="fi-btnrow"><Button variant={n.ditanggapiPada ? "secondary" : "primary"} onClick={() => setDi("tanggap")}>{n.ditanggapiPada ? "Ubah tanggapan" : "Tanggapi"}</Button></span>}
                </div></Section>
                {n.jenis === "bulan" ? <Section title="Ukuran" subtitle={terbuka ? "Ajukan keberatan bila ada angka yang menurut Anda keliru" : undefined}><DaftarButir butir={n.butir} aksi={(b) => terbuka && (tunggu.has(b.id) ? <Catatan>Keberatan Anda menunggu jawaban.</Catatan> : <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ajukan keberatan ${b.nama}`} onClick={() => setDi(b)}>Ajukan keberatan</Button></span>)} /></Section>
                    : <Section title="Penilaian bulanan" subtitle="Nilai di atas adalah rata-ratanya"><ul style={POLOS}>{n.bulanan.map((b) => <Baris key={b.masa} judul={namaMasa(b.masa)} lencana={<b className="fi-tnum">{angka(b.nilai)}</b>} />)}</ul></Section>}
                <DaftarKeberatan rows={d.keberatan} satuan={(b) => n.butir.find((x) => x.id === b)?.satuan ?? ""} />
                {di === "tanggap" && <FormTanggap n={n} {...form} />}
                {di && di !== "tanggap" && <FormKeberatan b={di} nilaiId={n.id} {...form} />}
            </>}
        </div>
    );
}
type Form = { jaga: Jaga; kirim: Kirim; onTutup: () => void; onJadi: (t: string) => void };
function FormTanggap({ n, jaga, kirim, onTutup, onJadi }: Form & { n: IsiRinci["nilai"] }) {
    const [t, setT] = useState(n.tanggapan);
    return <DialogIsian jaga={jaga} terisi={t !== n.tanggapan} open onClose={onTutup} title={`Tanggapi penilaian ${n.namaMasa}`} description="Dibaca penilai Anda dan HRD. Boleh dikosongkan bila hanya ingin menyatakan sudah membaca." confirmLabel="Kirim tanggapan" onConfirm={async () => { await kirim("tanggapi", { id: n.id, tanggapan: t }); onJadi("Tanggapan Anda sudah terkirim."); }}><IsianPanjang label="Tanggapan" baris={4} maks={2000} nilai={t} onUbah={setT} /></DialogIsian>;
}
function FormKeberatan({ b, nilaiId, jaga, kirim, onTutup, onJadi }: Form & { b: Butir; nilaiId: string }) {
    const [t, setT] = useState(""), [id] = useState(uuid);
    return <DialogIsian jaga={jaga} terisi={t !== ""} open onClose={onTutup} title={`Keberatan atas ${b.nama}`} description="Penilaiannya belum bisa diselesaikan sebelum keberatan ini dijawab." confirmLabel="Kirim keberatan" confirmDisabled={t.trim().length < 15 ? "Jelaskan apa yang keliru, minimal 15 huruf" : undefined} onConfirm={async () => { await kirim("keberatan", { id, nilaiId, butir: b.id, isi: t }); onJadi("Keberatan Anda sudah terkirim."); }}><IsianPanjang label="Apa yang keliru" required baris={4} maks={1000} help="Sebutkan angka yang menurut Anda benar dan dari mana." nilai={t} onUbah={setT} /></DialogIsian>;
}
/** Bagian atasan di Tim saya. */
export function TimKinerja({ lihat, jaga, onSelesai }: { lihat: "nilai" | "kemampuan"; jaga: Jaga; onSelesai: (t: string) => void }) {
    const [di, setDi] = useState({ masa: "", id: "" });
    if (lihat === "kemampuan") return <Kemampuan kabar={onSelesai} jaga={jaga} />;
    return di.id ? <Rinci key={di.id} id={di.id} tim kabar={onSelesai} jaga={jaga} onKembali={() => jaga.tanya(() => setDi({ ...di, id: "" }))} /> : <Daftar key={di.masa} masa={di.masa} tim kabar={onSelesai} onMasa={(masa) => setDi({ masa, id: "" })} onBuka={(id, masa) => setDi({ masa, id })} />;
}
