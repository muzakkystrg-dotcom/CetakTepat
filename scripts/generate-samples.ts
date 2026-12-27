import { generateAllSamplePdfs } from "../src/lib/pdf/generate-samples";

async function main() {
  const files = await generateAllSamplePdfs();
  console.log("Berhasil membuat 3 PDF sampel sintetis:");
  for (const f of files) {
    console.log(" -", f);
  }
}

main().catch((err) => {
  console.error("Gagal membuat PDF sampel:", err);
  process.exit(1);
});
