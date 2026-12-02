let myChart = null;
let cachedParsedData = null;
let currentCategory = 'all';

// リポジトリ内のデータファイル（TSV・CSVどちらの形式でも自動判別）
const DATA_FILE_URL = 'data.tsv';
const INSIGHT_FILE_URL = 'insight.txt';

// グラフ用の視認性の高いカラーパレット
const CHART_COLORS = [
    '#e63946', '#f4a261', '#e9c46a', '#2a9d8f',
    '#457b9d', '#6c5ce7', '#00b4d8', '#ff6b6b',
    '#ff9f1c', '#2ec4b6', '#8338ec', '#3a86ff'
];

document.addEventListener('DOMContentLoaded', () => {
    // 価格データとAI予測を独立して読み込む（片方が失敗しても巻き添えにしない）
    loadPriceData();
    loadInsightData();
});

// 1. 価格データ（data.tsv）の読み込み → グラフ＆直近12ヶ月表の生成
async function loadPriceData() {
    try {
        const noCache = `?_=${Date.now()}`;
        const response = await fetch(`${DATA_FILE_URL}${noCache}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`${DATA_FILE_URL} の取得に失敗しました`);
        const rawText = await response.text();

        cachedParsedData = parsePriceData(rawText);
        if (cachedParsedData.labels.length === 0) {
            throw new Error('有効な価格データが見つかりませんでした');
        }

        drawChart(cachedParsedData);
        renderTable(cachedParsedData, currentCategory);
    } catch (error) {
        console.error('価格データ読み込みエラー:', error);
        document.getElementById('table-container').innerHTML =
            '<p style="padding: 12px; margin: 0; color: #c00;">価格データの読み込みに失敗しました。</p>';
    }
}

// 2. AI予測テキスト（insight.txt）の読み込み
async function loadInsightData() {
    try {
        const noCache = `?_=${Date.now()}`;
        const response = await fetch(`${INSIGHT_FILE_URL}${noCache}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`${INSIGHT_FILE_URL} の取得に失敗しました`);
        const insightText = await response.text();

        document.getElementById('prediction-text').innerText = insightText;
    } catch (error) {
        console.error('AI予測読み込みエラー:', error);
        document.getElementById('prediction-text').innerText = '予測データの読み込みに失敗しました。';
    }
}

// TSV（タブ区切り）およびCSV（カンマ区切り・引用符付き）対応の行分割
function splitDataRow(line, isTSV) {
    if (isTSV) {
        return line.split('\t').map(cell => cell.trim().replace(/^"|"$/g, ''));
    }
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
            inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
            result.push(current.trim());
            current = '';
        } else {
            current += char;
        }
    }
    result.push(current.trim());
    return result;
}

// データ解析（年・月列の自動結合＆直近12ヶ月抽出）
function parsePriceData(rawText) {
    const lines = rawText
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .trim()
        .split('\n')
        .filter(line => line.trim() !== '');

    if (lines.length < 2) {
        return { labels: [], datasets: [] };
    }

    const isTSV = lines[0].includes('\t');
    const headers = splitDataRow(lines[0], isTSV);

    // 1列目が「年」、2列目が「月」の場合は自動で「YYYY/MM」ラベルに結合する
    const hasYearMonthCols =
        headers.length >= 3 &&
        headers[0].includes('年') &&
        headers[1].includes('月');

    const dataStartIndex = hasYearMonthCols ? 2 : 1;

    let labels = [];
    const datasets = [];

    for (let i = dataStartIndex; i < headers.length; i++) {
        const colorIndex = (i - dataStartIndex) % CHART_COLORS.length;
        const color = CHART_COLORS[colorIndex];
        datasets.push({
            label: headers[i].trim(),
            data: [],
            borderColor: color,
            backgroundColor: color + '33',
            borderWidth: 2,
            pointRadius: 3,
            tension: 0.1,
            hidden: false
        });
    }

    for (let i = 1; i < lines.length; i++) {
        const row = splitDataRow(lines[i], isTSV);
        if (row.length <= dataStartIndex) continue;

        let label = '';
        if (hasYearMonthCols) {
            const year = row[0].replace(/[^0-9]/g, '');
            const month = row[1].replace(/[^0-9]/g, '');
            if (!year || !month) continue;
            label = `${year}/${month.padStart(2, '0')}`;
        } else {
            label = row[0];
            if (!label) continue;
        }

        labels.push(label);

        for (let j = dataStartIndex; j < headers.length; j++) {
            const rawCell = row[j] !== undefined ? row[j] : '';
            const cleaned = rawCell.replace(/[^0-9.-]/g, '');
            const value = cleaned === '' ? null : Number(cleaned);
            datasets[j - dataStartIndex].data.push(isNaN(value) ? null : value);
        }
    }

    // 直近12ヶ月分だけを残す
    const MAX_MONTHS = 12;
    if (labels.length > MAX_MONTHS) {
        labels = labels.slice(-MAX_MONTHS);
        datasets.forEach(dataset => {
            dataset.data = dataset.data.slice(-MAX_MONTHS);
        });
    }

    return { labels, datasets };
}

// カテゴリ判定（グラフと表で共通利用）
function isCategoryMatch(label, category) {
    if (category === 'all') return true;
    if (category === 'gohan') return label.includes('合板');
    if (category === 'chip') return label.includes('チップ');
    if (category === 'seizai') return !label.includes('合板') && !label.includes('チップ');
    return true;
}

// グラフ描画
function drawChart(parsedData) {
    if (typeof Chart === 'undefined') {
        document.getElementById('chart-container').innerHTML =
            '<div class="chart-error">グラフ描画ライブラリ（chart.umd.min.js）が読み込めませんでした。下の価格一覧表をご確認ください。</div>';
        return;
    }

    const ctx = document.getElementById('priceChart').getContext('2d');
    if (myChart) myChart.destroy();

    myChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: parsedData.labels,
            datasets: parsedData.datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top' },
                tooltip: {
                    mode: 'index',
                    intersect: false,
                    callbacks: {
                        label: (context) => {
                            const val = context.parsed.y;
                            const formatted = val !== null ? val.toLocaleString() + ' 円/㎥' : '-';
                            return `${context.dataset.label}: ${formatted}`;
                        }
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: false,
                    title: { display: true, text: '価格 (円/㎥)' },
                    ticks: {
                        callback: (value) => value.toLocaleString()
                    }
                }
            }
        }
    });
}

// 直近12ヶ月のHTML表を描画（最新月が一番上）
function renderTable(parsedData, category) {
    const container = document.getElementById('table-container');
    const visibleDatasets = parsedData.datasets.filter(ds => isCategoryMatch(ds.label, category));

    let html = '<table class="price-table"><thead><tr><th>年月</th>';
    visibleDatasets.forEach(ds => {
        html += `<th>${escapeHtml(ds.label)}</th>`;
    });
    html += '</tr></thead><tbody>';

    // 新しい月が上に来るよう逆順で出力
    for (let i = parsedData.labels.length - 1; i >= 0; i--) {
        html += `<tr><td>${escapeHtml(parsedData.labels[i])}</td>`;
        visibleDatasets.forEach(ds => {
            const val = ds.data[i];
            const cellText = val !== null && val !== undefined ? val.toLocaleString() : '-';
            html += `<td>${cellText}</td>`;
        });
        html += '</tr>';
    }

    html += '</tbody></table>';
    container.innerHTML = html;
}

// 絞り込みボタン機能（グラフと表の両方を連動更新）
function filterCategory(category, btnElement) {
    currentCategory = category;

    // ボタンの選択状態（active）を更新
    if (btnElement) {
        document.querySelectorAll('.filter-buttons button').forEach(btn => {
            btn.classList.remove('active');
        });
        btnElement.classList.add('active');
    }

    if (myChart) {
        myChart.data.datasets.forEach((dataset) => {
            dataset.hidden = !isCategoryMatch(dataset.label, category);
        });
        myChart.update();
    }

    if (cachedParsedData) {
        renderTable(cachedParsedData, category);
    }
}

// HTMLエスケープ用ヘルパー
function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
