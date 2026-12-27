import { resetDemoDatabase } from "../src/db/seed";

async function main() {
  await resetDemoDatabase();
  console.log("Database CetakTepat berhasil di-seed ke kondisi demo awal.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Gagal seed database:", err);
  process.exit(1);
});
