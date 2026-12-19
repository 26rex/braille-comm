import { cleanText, splitText } from '../src/services/textClean'
import { textToPinyin, findMissingChars } from '../src/services/pinyin'
import { encodeText, encodeFullText, encodeFullDetail, segmentByDictionary, cellsToBytes } from '../src/services/braille'
import { decodeCells, decodeToPinyin, describeCode } from '../src/services/braille-decode'
import { packFrame, unpackFrame } from '../src/services/protocol'
import { buildHwSteps, padToHwWindow, frameForHwPage } from '../src/services/hwSteps'
import { encodeWav, downsampleToInt16, h5MicSupported } from '../src/services/h5Mic'

let pass = 0, fail = 0
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`✅ ${name}${detail ? ' | ' + detail : ''}`) }
  else { fail++; console.log(`❌ ${name}${detail ? ' | ' + detail : ''}`) }
}

// 測試 1: 文本清洗
// 「你好好好啊」：連續「好好好」合併為「好」，句尾「啊」為獨立語氣詞被過濾
check('清洗: 重複字去重', cleanText('你好好好啊') === '你好')
check('清洗: 3+重複合併', cleanText('好好好') === '好')
check('清洗: 正常重複詞保留', cleanText('謝謝大家') === '謝謝大家')
check('清洗: 語氣詞過濾', cleanText('你好啊，今天天氣很好嗯') === '你好，今天天氣很好')

// 測試 2: 拼音
const py = textToPinyin('你好')
check('拼音: 你好轉換', py !== null && py.length === 2)
check('拼音: 你 = n+i+3聲', py?.[0]?.initial === 'n' && py?.[0]?.final === 'i' && py?.[0]?.tone === '3')

// 測試 3: 盲文編碼（依據《國家通用盲文方案》官方點位）
const cells = encodeText(py!)
check('編碼: 你好 產生 6 單元（聲母+韻母+聲調x2）', cells.length === 6, `實際 ${cells.length}`)
const niCells = encodeText([{ initial: 'n', final: 'i', tone: '3' }])
check('編碼: 「你」聲母 n = 點位1,3,4,5（官方）', niCells[0].dots.join(',') === 'true,false,true,true,true,false')
check('編碼: 「你」韻母 i = 點位2,4（官方）', niCells[1].dots.join(',') === 'false,true,false,true,false,false')
check('編碼: 「你」上聲 = 點位3（官方）', niCells[2].dots.join(',') === 'false,false,true,false,false,false')
const haoCells = encodeText([{ initial: 'h', final: 'ao', tone: '3' }])
check('編碼: 「好」聲母 h = 點位1,2,5（官方）', haoCells[0].dots.join(',') === 'true,true,false,false,true,false')
check('編碼: 「好」韻母 ao = 點位2,3,5（官方）', haoCells[1].dots.join(',') === 'false,true,true,false,true,false')
const shengCells = encodeText([{ initial: 'sh', final: 'eng', tone: '1' }])
check('編碼: 聲母 sh = 點位1,5,6（官方）', shengCells[0].dots.join(',') === 'true,false,false,false,true,true')
check('編碼: 陰平 = 點位1（官方）', shengCells[2].dots.join(',') === 'true,false,false,false,false,false')
const quCells = encodeText([{ initial: 'q', final: 'üan', tone: '4' }])
check('編碼: 去聲 = 點位2,3（官方）', quCells[2].dots.join(',') === 'false,true,true,false,false,false')
const lingCells = encodeText([{ initial: '', final: 'er', tone: '2' }])
check('編碼: 零聲母不產生聲母方', lingCells.length === 2 && lingCells[0].dots.join(',') === 'true,true,true,false,true,false')

// 測試 4: 封包 + 解幀
const bytes = cellsToBytes(cells)
const frame = packFrame(bytes)
check('封包: 幀頭 0xAA', frame[0] === 0xaa)
check('封包: 長度字段', frame[1] === bytes.length)
const payload = unpackFrame(frame)
check('解幀: 數據一致', payload !== null && Array.from(payload).join() === Array.from(bytes).join())

// 測試 5: 校驗位防錯
const bad = Uint8Array.from(frame); bad[2] ^= 0xff
check('校驗: 篡改幀被拒絕', unpackFrame(bad) === null)
const badHead = Uint8Array.from(frame); badHead[0] = 0xbb
check('校驗: 錯誤幀頭被拒絕', unpackFrame(badHead) === null)

// 測試 6: 長文本分段
const segs = splitText('大家好，現在開始上課，請同學們翻開書本')
check('分段: 3 段', segs.length === 3, JSON.stringify(segs))

// 測試 7: 完整詞庫下，常見漢字均可轉換
const missing = findMissingChars('你好測試')
check('詞典: 完整詞庫無缺失字', missing.length === 0, missing.join(' '))
check('詞典: 長句全覆蓋', textToPinyin('我們現在開始上課').length === 8)

// 測試 8: 標點盲文編碼
const punct = encodeFullText('好。')
// 好 = h(1,2,5) + ao(2,3,5) + 上聲(3)；句號 = (5) + (2,3)
check('標點: 句號佔兩方', punct.length === 5, String(punct.length))
check('標點: 句號第一方 = 點位5（官方）', punct[3].dots.join(',') === 'false,false,false,false,true,false')
check('標點: 句號第二方 = 點位2,3（官方）', punct[4].dots.join(',') === 'false,true,true,false,false,false')
const q = encodeFullText('你好嗎？')
const qm = q[q.length - 2]
check('標點: 問號第一方 = 點位5（官方）', qm.dots.join(',') === 'false,false,false,false,true,false')
const ex = encodeFullText('好！')
check('標點: 感嘆號兩方 (5,6)+(2)', ex[3].dots.join(',') === 'false,false,false,false,true,true' && ex[4].dots.join(',') === 'false,true,false,false,false,false')

// 測試 9: 分詞連寫（詞間空方）
const seg = encodeFullText('我們 上課')
// 我們(6方，含們陽平調) + 空方 + 上課(6方)
check('分詞: 詞間插入空方', seg.some(c => c.code === 0))
check('分詞: 空方位置在「我們」之後', seg[6].code === 0, String(seg.length))
// 標點前後不加空方：好(3方)+句號(2方)+好(3方)，全程無空方
const noSpace = encodeFullText('好。好')
check('分詞: 標點後不加空方', noSpace.length === 8 && noSpace.every(c => c.code !== 0), String(noSpace.length))

// 測試 10: 盲文反向解碼（編碼 → 解碼回環）
const rt1 = decodeToPinyin(encodeFullText('你好'))
check('解碼: 「你好」回環 = ni3 hao3', rt1 === 'ni3 hao3', rt1)
const rt2 = decodeToPinyin(encodeFullText('我們現在開始上課'))
check('解碼: 長句回環', rt2 === 'wo3 men2 xian4 zai4 kai1 shi3 shang4 ke4', rt2)
const rt3 = decodeToPinyin(encodeFullText('好。'))
check('解碼: 句號反向解碼', rt3 === 'hao3 。', rt3)
const rt4 = decodeToPinyin(encodeFullText('我去學校'))
check('解碼: j/q/x 歧義消解（ü）', rt4 === 'wo3 qü4 xüe2 xiao4', rt4)
// 空方回環
const rt5 = decodeCells(encodeFullText('我們 上課'))
check('解碼: 空方保留', rt5.some(t => t.kind === 'space'))
// 標點後直接接字（無空方）
const rt6 = decodeToPinyin(encodeFullText('請再說一次，謝謝！'))
check('解碼: 標點混合句回環', rt6.includes('，') && rt6.includes('！'), rt6)

// 測試 11: 詞／字分組（硬件一次一字／一次一詞）
const detail = encodeFullDetail('我們上課。')
check('分組: 詞單元 = 我們/上課/。', detail.words.map(w => w.text).join('|') === '我們|上課|。', detail.words.map(w => w.text).join('|'))
check('分組: 字單元總數 = 5', detail.words.reduce((n, w) => n + w.chars.length, 0) === 5)
check('分組: 逐字盲方拼回詞盲方', detail.words.every(w =>
  w.chars.flatMap(c => c.cells).map(c => c.code).join() === w.cells.map(c => c.code).join()
))
const nonSpaceSum = detail.words.reduce((n, w) => n + w.cells.length, 0)
check('分組: 平面序列 = 詞盲方 + 1 個詞間空方', detail.cells.length - nonSpaceSum === 1, `${detail.cells.length} - ${nonSpaceSum}`)

// 測試 12: 硬件分批（8 格視窗、一次一字／一次一詞）
const wordSteps = buildHwSteps(detail.words, detail.cells, 'word')
check('硬件: 一次一詞 = 3 步（我們/上課/。）', wordSteps.length === 3 && wordSteps[0].label === '我們', wordSteps.map(s => s.label).join('|'))
const charSteps = buildHwSteps(detail.words, detail.cells, 'char')
check('硬件: 一次一字 = 5 步', charSteps.length === 5 && charSteps.map(s => s.label).join('') === '我們上課。', charSteps.map(s => s.label).join(''))
check('硬件: 每屏最多 8 方', wordSteps.every(s => s.pages.every(p => p.length <= 8)))
const longWord = [{
  text: '九方詞',
  cells: Array.from({ length: 9 }, (_, i) => ({ code: (i % 63) + 1, dots: [] as boolean[] })),
  chars: [],
  isPunct: false
}]
const longSteps = buildHwSteps(longWord, longWord[0].cells as any, 'word')
check('硬件: 超過 8 方的詞自動分屏（2 屏）', longSteps.length === 1 && longSteps[0].pages.length === 2 && longSteps[0].pages[1].length === 1)
const padded = padToHwWindow(detail.cells.slice(0, 3))
check('硬件: 不足 8 方補空方', padded.length === 8 && padded.slice(3).every(c => c.code === 0))
const hwFrame = frameForHwPage(detail.cells.slice(0, 3))
const hwPayload = unpackFrame(hwFrame)
check('硬件: 幀 payload 固定 8 方、可解幀、<=20 字節', hwPayload !== null && hwPayload.length === 8 && hwFrame.length === 11 && hwFrame.length <= 20)
check('硬件: 補零後尾格為空方', hwPayload !== null && hwPayload[7] === 0)

// 測試 13: 無 Intl.Segmenter 時的詞表後備分詞
const dictSeg = segmentByDictionary('我們現在開始上課')
check('分詞後備: 詞表最大匹配', dictSeg.join('|') === '我們|現在|開始|上課', dictSeg.join('|'))

// 測試 14: 阿拉伯數字（數號 3,4,5,6 + a~j 數字方，GB/T 15720 §4.4）
const num = encodeFullText('2026')
check('數字: 2026 = 數號,2,0,2,6（5 方）', num.map(c => c.code).join(',') === '60,3,26,3,11', num.map(c => c.code).join(','))
const numFull = encodeFullText('１２３')
check('數字: 全形數字與半形同碼', numFull.map(c => c.code).join(',') === encodeFullText('123').map(c => c.code).join(','), numFull.map(c => c.code).join(','))
const numHan = encodeFullText('2026年')
check('數字: 數字與漢字之間補空方', numHan.length === 9 && numHan[5].code === 0, numHan.map(c => c.code).join(','))
check('數字: 數字→拼音解碼回 2026', decodeToPinyin(num) === '2026', decodeToPinyin(num))
const dateCells = encodeFullText('2026-12-14')
check('數字: 連接號 (3,6) 保留日期分段', dateCells.filter(c => c.code === 36).length === 2, dateCells.map(c => c.code).join(','))
check('數字: 日期解碼出三組數字', decodeCells(dateCells).filter(t => t.kind === 'digit').map(t => (t as any).value).join(',') === '2026,12,14')
check('數字: 點方查閱認得數號', describeCode(60).some(h => h.type === '數號'))
check('數字: 點方查閱認得數字 2', describeCode(3).some(h => h.type === '數字' && h.label.startsWith('2')))

// 測試 15: 數字／字母與硬件步進分組
const numDetail = encodeFullDetail('2026年3月')
check('數字: 一次一詞分組 2026/年/3/月', buildHwSteps(numDetail.words, numDetail.cells, 'word').map(s => s.label).join('|') === '2026|年|3|月', buildHwSteps(numDetail.words, numDetail.cells, 'word').map(s => s.label).join('|'))
const numCharSteps = buildHwSteps(numDetail.words, numDetail.cells, 'char')
check('數字: 一次一字 7 步（2/0/2/6/年/3/月）', numCharSteps.map(s => s.label).join('') === '2026年3月' && numCharSteps.length === 7)
check('數字: 首個數字步含數號（2 方）', numDetail.words[0].chars[0].cells.length === 2 && numDetail.words[0].chars[0].cells[0].code === 60)
check('數字: 一次一字每個數字步都帶數號（60+數字）', numCharSteps.slice(0, 4).every(s => s.cells.length === 2 && s.cells[0].code === 60), numCharSteps.slice(0, 4).map(s => s.cells.map(c => c.code).join('.')).join(' '))
check('數字: 詞表後備分詞保留數字串', segmentByDictionary('2026年3月').join('|') === '2026|年|3|月', segmentByDictionary('2026年3月').join('|'))

// 測試 16: 拉丁字母（大寫號 6、小寫號 5,6，§4.1）
const lat = encodeFullText('WiFi')
check('字母: WiFi = 大寫號w 小寫號i 大寫號f 小寫號i', lat.map(c => c.code).join(',') === '32,58,48,10,32,11,48,10', lat.map(c => c.code).join(','))
const abc = encodeFullText('abc')
check('字母: 小寫連寫只加一次小寫號（⠰abc）', abc.map(c => c.code).join(',') === '48,1,3,9', abc.map(c => c.code).join(','))
check('字母: 詞表後備分詞保留字母串', segmentByDictionary('WiFi上課').join('|') === 'WiFi|上課', segmentByDictionary('WiFi上課').join('|'))
check('字母: 點方查閱認得小寫號', describeCode(48).some(h => h.type === '字母號'))
const latDetail = encodeFullDetail('WiFi')
const latCharSteps = buildHwSteps(latDetail.words, latDetail.cells, 'char')
check('字母: 一次一字每步帶回字母號（32,48,32,48）', latCharSteps.map(s => s.cells[0].code).join(',') === '32,48,32,48', latCharSteps.map(s => s.cells[0].code).join(','))

// 測試 17: H5 網頁版麥克風（WAV 編碼／降採樣）
const wavPcm = new Int16Array([0, 1000, -1000, 32767, -32768])
const wavBuf = encodeWav(wavPcm, 16000)
const wavView = new DataView(wavBuf)
const wavAscii = (off: number, n: number) => String.fromCharCode(...new Uint8Array(wavBuf, off, n))
check('H5: WAV 檔頭 RIFF/WAVE/fmt/data', wavAscii(0, 4) === 'RIFF' && wavAscii(8, 4) === 'WAVE' && wavAscii(12, 4) === 'fmt ' && wavAscii(36, 4) === 'data')
check('H5: WAV 16k 單聲道 16bit', wavView.getUint32(24, true) === 16000 && wavView.getUint16(22, true) === 1 && wavView.getUint16(34, true) === 16)
check('H5: WAV 長度與 DataLen', wavBuf.byteLength === 44 + wavPcm.length * 2 && wavView.getUint32(40, true) === wavPcm.length * 2 && wavView.getUint32(4, true) === 36 + wavPcm.length * 2)
check('H5: WAV 樣本值原樣寫入', new Int16Array(wavBuf, 44).join(',') === wavPcm.join(','))
const ds48 = new Float32Array(48000).fill(0.5)
const dsOut = downsampleToInt16(ds48, 48000, 16000)
check('H5: 48k→16k 降採樣長度 1/3', dsOut.length === 16000, `實際 ${dsOut.length}`)
check('H5: 降採樣振幅保留並轉 16bit', Math.abs(dsOut[100] - 16383) <= 2, String(dsOut[100]))
const dsSame = downsampleToInt16(new Float32Array([0.25, -0.25]), 16000, 16000)
check('H5: 同採樣率直接轉換', dsSame.length === 2 && Math.abs(dsSame[0] - 8192) <= 2 && Math.abs(dsSame[1] + 8192) <= 2)
check('H5: 非瀏覽器環境 h5MicSupported() = false', h5MicSupported() === false)

console.log(`\n結果: ${pass} 通過, ${fail} 失敗`)
process.exit(fail > 0 ? 1 : 0)
