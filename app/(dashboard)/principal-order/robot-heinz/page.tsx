/*
 * Tujuan: Rute /principal-order/robot-heinz — akun Dome robot + antrean Dome yang dibaca robot (mode baca).
 * Caller: menu Penjualan › Robot Heinz. Guard halaman: layout dashboard (prefix /principal-order = order.view).
 * Dependensi: resolveRequestPermissionsH, FioriScope, RobotHeinz (klien).
 * Main Functions: RobotHeinzPage. Side Effects: Membaca session/permission.
 */
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { FioriScope } from "@/components/fiori/Scope";
import RobotHeinz from "./RobotHeinz";

export default async function RobotHeinzPage() {
    const { perms } = await resolveRequestPermissionsH();
    return <FioriScope><RobotHeinz bolehUbah={Boolean(perms?.has("order.create"))} bolehAntre={Boolean(perms?.has("order.edit"))} /></FioriScope>;
}
