/*
 * Tujuan: Rute /otomatis (owner Q834-Q843): semua pekerjaan yang berjalan sendiri, hasilnya, pemiliknya, dan jedanya.
 * Caller: menu Pengaturan, tile Beranda. Guard: layout dashboard (lib/rbac: otomatis.view atau otomatis.atur). Dependensi: FioriScope, Otomatis (klien). Main Functions: OtomatisPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Otomatis from "./Otomatis";

export default function OtomatisPage() { return <FioriScope><Otomatis /></FioriScope>; }
