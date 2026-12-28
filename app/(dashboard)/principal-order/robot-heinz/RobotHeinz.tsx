"use client";
/*
 * Tujuan: Layar Robot Heinz. Dua pekerjaan, satu fokus per keadaan: sebelum akun Dome ada, layar = form menghubungkan akun;
 *   sesudahnya, layar = ProsesDome (robot mengerjakan kredit -> despatch, docs/ROBOT_HEINZ_DOME.md), antrean Dome per langkah,
 *   riwayat putaran pantau, dan akun satu baris. Audit anti-slop 001 (30 Nov 2026) no. 1–12.
 *   Di bawahnya: FakturHeinz (Ekspor invoice Dome -> Antrean Faktur).
 * Caller: app/(dashboard)/principal-order/robot-heinz/page.tsx.
 * Dependensi: /api/principal-order/dome/robot, components/fiori, ../bersama (tulis), ./kabar, ./ProsesDome, ./SoDitahan, ./FakturHeinz.
 * Main Functions: RobotHeinz. Side Effects: POST akun (uji login Dome), POST baca (satu putaran pantau); tombol ProsesDome.
 */
import { useState } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { Button, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { tulis } from "../bersama";
import FakturHeinz from "./FakturHeinz";
import { kabarGagal, type Kabar } from "./kabar";
import ProsesDome, { type DataProses } from "./ProsesDome";
import SoDitahan, { type KelompokDitahan } from "./SoDitahan";

type Langkah = { kode: string; judul: string; menunggu?: number | null; contoh?: string; galat?: string };
type Riwayat = Record<string, string | number | null> & { waktu: string; berhenti?: string };
type Data = {
    akun: { user: string; userServer?: string | null; diperbarui?: string; oleh?: string; sumber: "web" | "env" } | null;
    terakhir: { waktu: string; langkah: Langkah[]; berhenti?: string } | null;
    riwayat: Riwayat[];
    contoh: string[];
    langkah: Array<{ kode: string; judul: string }>;
    proses: DataProses;
    bolehRobot: boolean;
    ditahan: KelompokDitahan[];
    ditahanDibaca: string;
};

const API = "/api/principal-order/dome/robot";
const jam = (iso?: string) => iso ? `${new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA` : "-";

async function muat(): Promise<Load<Data>> {
    try {
        const r = await fetch(API, { cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? { status: "siap", data: j as Data } : { status: "galat", error: j.error || `HTTP ${r.status}` };
    } catch {
        return { status: "galat", error: "Server tidak dapat dihubungi" };
    }
}

const kirim = (body: Record<string, string>) => tulis(API, { body, gagal: "Permintaan ditolak robot Dome" });

/**
 * Satu putaran riwayat sebagai satu kalimat pendek: sebab berhenti, langkah yang menunggu, atau "tidak ada yang menunggu".
 * Langkah tanpa kunci = tidak dijalankan (putaran berhenti lebih dulu), BUKAN galat.
 */
function hasilPutaran(r: Riwayat, langkah: Data["langkah"]) {
    if (r.berhenti) return `Berhenti: ${r.berhenti}`;
    const dijalankan = langkah.filter((l) => l.kode in r);
    if (dijalankan.length < langkah.length) return `Berhenti di ${dijalankan.at(-1)?.judul ?? langkah[0]?.judul}`;
    const galat = dijalankan.filter((l) => r[l.kode] === null).map((l) => l.judul);
    const ada = dijalankan.filter((l) => Number(r[l.kode]) > 0).map((l) => `${l.judul} ${r[l.kode]}`);
    return [...ada, ...(galat.length ? [`gagal di ${galat.join(", ")}`] : [])].join(" · ") || "Tidak ada yang menunggu";
}

function FormAkun({ onTersimpan, onBatal }: { onTersimpan: () => void; onBatal?: () => void }) {
    const [user, setUser] = useState("");
    const [pass, setPass] = useState("");
    const [beda, setBeda] = useState(false);
    const [userServer, setUserServer] = useState("");
    const [passServer, setPassServer] = useState("");
    const [sibuk, setSibuk] = useState(false);
    const [galat, setGalat] = useState<Kabar | null>(null);
    const kurang = !user.trim() || !pass ? "Isi user dan password Dome dulu"
        : beda && (!userServer.trim() || !passServer) ? "Isi user dan password login pertama, atau hilangkan centangnya" : undefined;

    const simpan = async () => {
        setSibuk(true);
        setGalat(null);
        try {
            await kirim({ aksi: "akun", user, pass, ...(beda ? { userServer, passServer } : {}) });
            onTersimpan();
        } catch (e) { setGalat(kabarGagal(e, "Login belum diterima Dome.", "Muat ulang halaman untuk melihat apakah akunnya sudah tersimpan")); }
        setSibuk(false);
    };

    return (
        <form onSubmit={(e) => { e.preventDefault(); if (!kurang) void simpan(); }} style={{ display: "grid", gap: "var(--stack)" }}>
            <div className="fi-formgrid">
                <FormField label="User Dome" required help="Username di halaman login Dome. Sebaiknya akun khusus robot.">
                    {(a) => <input {...a} className="fi-input" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />}
                </FormField>
                <FormField label="Password Dome" required>
                    {(a) => <input {...a} className="fi-input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />}
                </FormField>
            </div>
            <label className="fi-check">
                <input type="checkbox" checked={beda} onChange={(e) => setBeda(e.target.checked)} />
                Dome meminta login dua kali, dan login pertama memakai user lain
            </label>
            {beda && (
                <div className="fi-formgrid">
                    <FormField label="User login pertama" required>
                        {(a) => <input {...a} className="fi-input" autoComplete="off" value={userServer} onChange={(e) => setUserServer(e.target.value)} />}
                    </FormField>
                    <FormField label="Password login pertama" required>
                        {(a) => <input {...a} className="fi-input" type="password" autoComplete="new-password" value={passServer} onChange={(e) => setPassServer(e.target.value)} />}
                    </FormField>
                </div>
            )}
            {galat && <MessageStrip tone={galat.tone} title={galat.judul} onClose={() => setGalat(null)}>{galat.teks}{galat.tone === "neg" ? " Akun tidak disimpan." : ""}</MessageStrip>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <Button type="submit" variant="primary" icon={<KeyRound className="fi-icon" aria-hidden />} busy={sibuk} disabled={Boolean(kurang)} disabledReason={sibuk ? "Sedang menguji login ke Dome" : kurang}>
                    Simpan &amp; uji login
                </Button>
                {onBatal && <Button variant="tertiary" onClick={onBatal} disabled={sibuk}>Batal</Button>}
            </div>
        </form>
    );
}

export default function RobotHeinz({ bolehUbah, bolehAntre }: { bolehUbah: boolean; bolehAntre: boolean }) {
    // `muat` fungsi tingkat modul = sudah stabil, jadi tidak perlu useCallback.
    const [data, muatUlang] = useLoad(muat);
    const [gantiAkun, setGantiAkun] = useState(false);
    const [membaca, setMembaca] = useState(false);
    const [galatBaca, setGalatBaca] = useState<Kabar | null>(null);
    const d = data.data;

    const bacaSekarang = async () => {
        setMembaca(true);
        setGalatBaca(null);
        try { await kirim({ aksi: "baca" }); } catch (e) { setGalatBaca(kabarGagal(e, "Antrean belum terbaca.")); }
        setMembaca(false);
        muatUlang();
    };

    const terakhir = new Map((d?.terakhir?.langkah ?? []).map((satu) => [satu.kode, satu]));
    const baris: Langkah[] = (d?.langkah ?? []).map((satu) => ({ ...satu, ...terakhir.get(satu.kode) }));
    const terekam = (kode: string) => (d?.contoh ?? []).filter((nama) => nama.startsWith(`${kode}_`)).length;
    const menunggu = (satu: Langkah) => satu.galat ? <StatusBadge tone="neg">gagal</StatusBadge>
        : typeof satu.menunggu === "number" ? <span className="fi-tnum">{satu.menunggu}</span>
        : <span className="fi-subtle" title="Tidak dijalankan di proses terakhir">-</span>;
    // Galat yang menghentikan putaran sudah dijelaskan di strip atas tabel; sel catatan hanya untuk galat langkah itu sendiri.
    const catatan = (satu: Langkah) => satu.galat && satu.galat !== d?.terakhir?.berhenti ? satu.galat : "";
    const loginDitolak = Boolean(d?.terakhir?.berhenti && /menolak login/.test(d.terakhir.berhenti));

    const isi = () => {
        if (data.status === "memuat" && !d) return <Skeleton rows={5} label="Memuat robot" />;
        if (!d) return <ErrorState message={data.error} onRetry={muatUlang} />;
        if (!d.akun) {
            return (
                <Section title="Hubungkan akun Dome" subtitle="cukup sekali, password disimpan dengan aman">
                    <div className="fi-sect-in">
                        {bolehUbah
                            ? <FormAkun onTersimpan={muatUlang} />
                            : <EmptyState title="Akun Dome robot belum diisi" message="Minta admin yang berhak mengubah order untuk mengisinya di layar ini." />}
                        <p className="fi-small fi-subtle" style={{ marginTop: "var(--stack)" }}>Sesudah tersimpan, robot membaca antrean tiap 10 menit, pukul 07.00 sampai 21.00 WITA.</p>
                    </div>
                </Section>
            );
        }
        return (
            <>
                {d.terakhir?.berhenti && (
                    <MessageStrip tone="neg" title={`Proses ${jam(d.terakhir.waktu)} berhenti sebelum selesai.`}>
                        {d.terakhir.berhenti}{loginDitolak && bolehUbah ? " Ganti akun di bagian bawah, atau tekan Baca sekarang untuk mencoba lagi." : ""}
                    </MessageStrip>
                )}
                {galatBaca && <MessageStrip tone={galatBaca.tone} title={galatBaca.judul} onClose={() => setGalatBaca(null)}>{galatBaca.teks}</MessageStrip>}
                <ProsesDome data={d.proses} bolehUbah={bolehUbah} bolehRobot={d.bolehRobot} onBerubah={muatUlang} />
                <SoDitahan kelompok={d.ditahan} dibaca={d.ditahanDibaca} bolehRobot={d.bolehRobot} onBerubah={muatUlang} />
                <ResponsiveTable<Langkah>
                    title={d.terakhir ? `Antrean Dome · dibaca ${jam(d.terakhir.waktu)}` : "Antrean Dome"}
                    status={data.status} error={data.error} onRetry={muatUlang}
                    columns={[
                        { key: "judul", header: "Langkah", cell: (r) => r.judul },
                        { key: "menunggu", header: "Menunggu", align: "end", cell: menunggu },
                        { key: "terekam", header: "Contoh form tersimpan", secondary: true, cell: (r) => terekam(r.kode) ? "Ya" : "Belum" },
                        { key: "catatan", header: "Catatan", secondary: true, cell: (r) => <span className="fi-small">{catatan(r)}</span> },
                    ]}
                    rows={d.terakhir ? baris : []} rowKey={(r) => r.kode}
                    mobileItem={(r) => <ListItem doc={r.judul} meta={catatan(r) || `Contoh form tersimpan: ${terekam(r.kode) ? "ya" : "belum"}`} amount={menunggu(r)} />}
                    empty={{ title: "Antrean belum pernah dibaca", message: "Tekan Baca sekarang, atau tunggu proses terjadwal berikutnya (tiap 10 menit, 07.00 sampai 21.00 WITA)." }}
                />
                <ResponsiveTable<Riwayat>
                    title="Riwayat proses" count={d.riwayat.length}
                    columns={[
                        { key: "waktu", header: "Waktu", cell: (r) => <span className="fi-tnum">{jam(r.waktu)}</span> },
                        { key: "hasil", header: "Hasil", cell: (r) => hasilPutaran(r, d.langkah) },
                    ]}
                    rows={d.riwayat} rowKey={(r) => r.waktu}
                    mobileItem={(r) => <ListItem doc={jam(r.waktu)} meta={hasilPutaran(r, d.langkah)} />}
                    empty={{ title: "Belum ada proses", message: "Proses terjadwal pertama tercatat di sini." }}
                />
                <Section title="Akun Dome" actions={bolehUbah && !gantiAkun ? <Button onClick={() => setGantiAkun(true)}>Ganti akun</Button> : undefined}>
                    <div className="fi-sect-in">
                        {gantiAkun
                            ? <FormAkun onTersimpan={() => { setGantiAkun(false); muatUlang(); }} onBatal={() => setGantiAkun(false)} />
                            : <KeyValues align="start" items={[
                                ["User Dome", d.akun.user],
                                ["User login pertama", d.akun.userServer || "sama dengan user Dome"],
                                ["Disimpan", d.akun.sumber === "web" ? `${jam(d.akun.diperbarui)}${d.akun.oleh ? `, oleh ${d.akun.oleh}` : ""}` : "dari pengaturan server"],
                            ]} />}
                    </div>
                </Section>
            </>
        );
    };

    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Penjualan</span></li><li><span aria-current="page">Robot Heinz</span></li></ol></nav>
                <div className="fi-page-bar">
                    <h1>Robot Heinz</h1>
                    <StatusBadge tone={d?.proses.atur.aktif ? "pos" : "info"}>{d?.proses.atur.aktif ? "Robot Dome aktif" : "Hanya membaca"}</StatusBadge>
                    <span className="fi-spacer" />
                    {bolehUbah && d?.akun && (
                        <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={membaca} disabled={membaca} disabledReason={membaca ? "Sedang membaca Dome" : undefined}
                            onClick={() => void bacaSekarang()}>Baca sekarang</Button>
                    )}
                </div>
                <p>Robot mengerjakan Dome dari cek kredit sampai despatch, lalu mengirim invoice-nya ke Antrean Faktur. Bila ada yang gagal, sebabnya tampil di sini.</p>
            </header>
            {isi()}
            <FakturHeinz bolehAntre={bolehAntre} />
        </div>
    );
}
