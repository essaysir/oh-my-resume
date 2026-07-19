import { chromium } from 'playwright';
import { calculateScale, getCssOverrides, buildPdfOptions } from './generate-resume-pdf';

const VIEWPORT_WIDTH = 794;
const MARGIN = { top: 11, right: 10, bottom: 11, left: 10 };
const URL = 'http://localhost:4000/oh-my-resume/';
const OUTPUT = '이력서_손주선_케이타운포유_260608.pdf';

const scale = calculateScale(VIEWPORT_WIDTH, MARGIN);
const pdfOptions = buildPdfOptions({ outputFile: OUTPUT, margin: MARGIN, scale });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: VIEWPORT_WIDTH, height: 1123 },
  deviceScaleFactor: 2,
});
await page.goto(URL, { waitUntil: 'networkidle' });
await page.addStyleTag({ content: getCssOverrides(VIEWPORT_WIDTH) });
await page.pdf(pdfOptions);
await browser.close();
console.log(`Generated: ${OUTPUT}`);
