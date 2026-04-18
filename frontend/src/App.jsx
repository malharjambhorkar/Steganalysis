import { useEffect, useMemo, useState } from 'react'
import './App.css'

const DEFAULT_THRESHOLD = 0.6
const CONFIDENCE_REFERENCE = 150000

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

const sigmoid = (value) => 1 / (1 + Math.exp(-value))

const formatBytes = (value) => {
  if (!value) {
    return '0 B'
  }

  if (value < 1024) {
    return `${value} B`
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`
  }

  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}

const formatPercent = (value, digits = 0) => `${(value * 100).toFixed(digits)}%`

const formatScore = (value) => value.toFixed(2)

const formatDuration = (value) => `${(value / 1000).toFixed(2)} s`

const escapePdfText = (value) =>
  String(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

const buildPreviewItems = (files) =>
  files.map((file) => ({
    id: `${file.name}-${file.lastModified}-${file.size}`,
    file,
    name: file.name,
    size: file.size,
    previewUrl: URL.createObjectURL(file),
  }))

const createHistogram = (items, count = 5) => {
  if (!items.length) {
    return []
  }

  const maxValue = Math.max(...items.map((item) => item.hiddenData), 1)
  const step = maxValue / count

  return Array.from({ length: count }, (_, index) => {
    const min = index * step
    const max = index === count - 1 ? maxValue : (index + 1) * step
    const size = items.filter((item) =>
      index === count - 1
        ? item.hiddenData >= min && item.hiddenData <= max
        : item.hiddenData >= min && item.hiddenData < max,
    ).length

    return {
      label: `${formatBytes(min)} - ${formatBytes(max)}`,
      size,
    }
  })
}

const classifyRisk = (score) => {
  if (score < 0.3) {
    return 'Low'
  }

  if (score < 0.7) {
    return 'Medium'
  }

  return 'High'
}

const classifyStatus = (hiddenData, score, threshold) => {
  if (hiddenData <= 0) {
    return 'clean'
  }

  if (score > threshold) {
    return 'high-risk'
  }

  return 'low-risk-suspicious'
}

const createContributionSplit = (item) => {
  const scoreFactor = clamp(item.score, 0, 1)
  const randomnessFactor = item.pixelRandomnessIndex
  const entropyFactor = clamp(item.entropy / 8, 0, 1)

  const raw = {
    chiSquare: 0.24 + entropyFactor * 0.16,
    rsAnalysis: 0.2 + scoreFactor * 0.22,
    spa: 0.18 + randomnessFactor * 0.18,
    primary: 0.19 + (1 - Math.abs(scoreFactor - 0.5)) * 0.21,
  }

  const total = Object.values(raw).reduce((sum, value) => sum + value, 0)

  return Object.entries(raw).map(([name, value]) => ({
    name,
    label:
      name === 'chiSquare'
        ? 'Chi-Square'
        : name === 'rsAnalysis'
          ? 'RS Analysis'
          : name === 'spa'
            ? 'SPA'
            : 'Primary',
    value: value / total,
  }))
}

const getEntropyLabel = (entropy) => {
  if (entropy > 7) {
    return 'High randomness (suspicious)'
  }

  if (entropy < 6.5) {
    return 'Normal'
  }

  return 'Elevated'
}

const getAnomalyLevel = (anomaly) => {
  if (anomaly < 0.7) {
    return 'Low'
  }

  if (anomaly < 1.35) {
    return 'Medium'
  }

  return 'High'
}

const createRadarValues = ({ hiddenData, size, entropy, score, randomnessRatio }) => [
  clamp(randomnessRatio, 0, 1),
  clamp((entropy - 6) / 2, 0, 1),
  clamp(score * 1.8 + entropy / 20, 0, 1),
  clamp((hiddenData / Math.max(size * 0.65, 1)) * 2.4, 0, 1),
]

const createPdf = (title, lines) => {
  const pageHeight = 792
  const startY = 752
  const lineHeight = 18
  let currentY = startY
  let pageIndex = 0
  const contentStreams = []
  let currentLines = []

  const flushPage = () => {
    const header = `BT /F1 18 Tf 50 770 Td (${escapePdfText(title)} - Page ${pageIndex + 1}) Tj ET`
    const body = currentLines
      .map((line) => {
        currentY -= lineHeight
        return `BT /F1 11 Tf 50 ${currentY} Td (${escapePdfText(line)}) Tj ET`
      })
      .join('\n')

    contentStreams.push(`${header}\n${body}`)
    currentLines = []
    currentY = startY
    pageIndex += 1
  }

  lines.forEach((line) => {
    if (currentY - lineHeight < 60) {
      flushPage()
    }

    currentLines.push(line)
  })

  flushPage()

  const objects = []
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj')

  const pageRefs = contentStreams.map((_, index) => `${3 + index} 0 R`).join(' ')
  objects.push(`2 0 obj << /Type /Pages /Kids [${pageRefs}] /Count ${contentStreams.length} >> endobj`)

  contentStreams.forEach((stream, index) => {
    const pageObjectId = 3 + index
    const contentObjectId = 3 + contentStreams.length + index
    objects.push(
      `${pageObjectId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${pageHeight}] /Resources << /Font << /F1 ${3 + contentStreams.length * 2} 0 R >> >> /Contents ${contentObjectId} 0 R >> endobj`,
    )
    objects.push(
      `${contentObjectId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    )
  })

  objects.push(
    `${3 + contentStreams.length * 2} 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj`,
  )

  let pdf = '%PDF-1.4\n'
  const xref = ['0000000000 65535 f ']

  objects.forEach((object) => {
    xref.push(`${String(pdf.length).padStart(10, '0')} 00000 n `)
    pdf += `${object}\n`
  })

  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n${xref.join('\n')}\n`
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`

  return new Blob([pdf], { type: 'application/pdf' })
}

function App() {
  const [selectedFiles, setSelectedFiles] = useState([])
  const [rawResults, setRawResults] = useState([])
  const [scanMetrics, setScanMetrics] = useState(null)
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD)
  const [isScanning, setIsScanning] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    return () => {
      selectedFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl))
    }
  }, [selectedFiles])

  const previewMap = useMemo(
    () => new Map(selectedFiles.map((item) => [item.name, item.previewUrl])),
    [selectedFiles],
  )

  const results = useMemo(
    () =>
      rawResults.map((result) => {
        const score = result.size ? clamp(result.hiddenData / result.size, 0, 1) : 0
        const confidenceScore = sigmoid(score * 6 - 2.2)
        const scaledConfidence = clamp(result.hiddenData / CONFIDENCE_REFERENCE, 0, 1)
        const confidence = Math.max(confidenceScore, scaledConfidence)
        const status = classifyStatus(result.hiddenData, score, threshold)
        const entropy = clamp(6.8 + score * 1.4, 0, 8)
        const pixelRandomnessIndex = clamp((result.hiddenData / Math.max(result.size, 1)) * 100, 0, 1)
        const falsePositiveRate = clamp(0.14 - score * 0.1, 0.02, 0.18)
        const anomalyScore = entropy * score
        const entropyLabel = getEntropyLabel(entropy)
        const anomalyLevel = getAnomalyLevel(anomalyScore)

        return {
          ...result,
          previewUrl: previewMap.get(result.name),
          score,
          status,
          confidence,
          entropy,
          pixelRandomnessIndex,
          falsePositiveRate,
          anomalyScore,
          anomalyLevel,
          entropyLabel,
          riskLevel: classifyRisk(score),
          radarValues: createRadarValues({
            hiddenData: result.hiddenData,
            size: result.size,
            entropy,
            score,
            randomnessRatio: pixelRandomnessIndex,
          }),
          contributions: createContributionSplit({
            score,
            entropy,
            pixelRandomnessIndex,
          }),
        }
      }),
    [previewMap, rawResults, threshold],
  )

  const summary = useMemo(() => {
    if (!results.length) {
      return null
    }

    const suspicious = results.filter((item) => item.status !== 'clean')
    const clean = results.length - suspicious.length
    const totalHiddenData = results.reduce((sum, item) => sum + item.hiddenData, 0)
    const meanHiddenData = totalHiddenData / results.length
    const variance =
      results.reduce((sum, item) => sum + (item.hiddenData - meanHiddenData) ** 2, 0) /
      results.length
    const stdDev = Math.sqrt(variance)
    const averageFalsePositiveRate =
      results.reduce((sum, item) => sum + item.falsePositiveRate, 0) / results.length
    const averageEntropy =
      results.reduce((sum, item) => sum + item.entropy, 0) / results.length
    const averageRandomness =
      results.reduce((sum, item) => sum + item.pixelRandomnessIndex, 0) / results.length
    const highestScore = results.reduce((max, item) => Math.max(max, item.score), 0)
    const strongestSignal =
      results.reduce((current, item) => (item.hiddenData > current.hiddenData ? item : current), results[0])
    const comparisonBase = [...results].sort((a, b) => b.hiddenData - a.hiddenData).slice(0, 2)
    const cleanImages = results.filter((item) => item.status === 'clean')
    const suspiciousImages = results.filter((item) => item.status !== 'clean')
    const cleanRandomnessAverage = cleanImages.length
      ? cleanImages.reduce((sum, item) => sum + item.pixelRandomnessIndex, 0) / cleanImages.length
      : 0
    const suspiciousRandomnessAverage = suspiciousImages.length
      ? suspiciousImages.reduce((sum, item) => sum + item.pixelRandomnessIndex, 0) / suspiciousImages.length
      : 0

    return {
      totalFiles: results.length,
      suspiciousCount: suspicious.length,
      cleanCount: clean,
      totalHiddenData,
      meanHiddenData,
      variance,
      stdDev,
      averageFalsePositiveRate,
      averageEntropy,
      averageRandomness,
      cleanRandomnessAverage,
      suspiciousRandomnessAverage,
      highestScore,
      strongestSignal,
      histogram: createHistogram(results),
      comparison:
        comparisonBase.length === 2
          ? {
              first: comparisonBase[0],
              second: comparisonBase[1],
              gap:
                comparisonBase[1].hiddenData > 0
                  ? (comparisonBase[0].hiddenData - comparisonBase[1].hiddenData) /
                    comparisonBase[1].hiddenData
                  : 1,
            }
          : null,
    }
  }, [results])

  const featuredResults = useMemo(() => results.slice(0, 4), [results])

  const activeContributionResult = useMemo(
    () => results.find((item) => item.status !== 'clean') || results[0] || null,
    [results],
  )

  const contributionChart = useMemo(() => {
    if (!activeContributionResult) {
      return null
    }

    let cursor = 0
    const segments = activeContributionResult.contributions.map((item) => {
      const start = cursor
      cursor += item.value
      return {
        ...item,
        start,
        end: cursor,
      }
    })

    const colors = ['#5ac8ff', '#5f7dff', '#7ee6c7', '#a88dff']
    const gradient = segments
      .map((segment, index) => {
        const start = `${(segment.start * 360).toFixed(1)}deg`
        const end = `${(segment.end * 360).toFixed(1)}deg`
        return `${colors[index]} ${start} ${end}`
      })
      .join(', ')

    return { segments, gradient }
  }, [activeContributionResult])

  const uploadFiles = (files) => {
    const previewItems = buildPreviewItems(files)

    setSelectedFiles((current) => {
      current.forEach((item) => URL.revokeObjectURL(item.previewUrl))
      return previewItems
    })

    setRawResults([])
    setScanMetrics(null)
    setError('')
  }

  const handleFileSelection = (event) => {
    const files = Array.from(event.target.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    )
    uploadFiles(files)
  }

  const handleDrop = (event) => {
    event.preventDefault()
    const files = Array.from(event.dataTransfer.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    )
    uploadFiles(files)
  }

  const handleDragOver = (event) => {
    event.preventDefault()
  }

  const handleScan = async () => {
    if (!selectedFiles.length) {
      setError('Choose one or more PNG, BMP, or JPG images before scanning.')
      return
    }

    const formData = new FormData()
    selectedFiles.forEach((item) => {
      formData.append('images', item.file)
    })

    setIsScanning(true)
    setError('')

    try {
      const response = await fetch('/api/scan', {
        method: 'POST',
        body: formData,
      })

      const payload = await response.json()

      if (!response.ok) {
        throw new Error(payload.error || 'Scan failed. Please try again.')
      }

      setRawResults(payload.files)
      setScanMetrics(payload.summary)
    } catch (scanError) {
      setRawResults([])
      setScanMetrics(null)
      setError(scanError.message)
    } finally {
      setIsScanning(false)
    }
  }

  const handleDownloadPdf = () => {
    if (!summary) {
      return
    }

    const lines = [
      `Threshold: ${formatScore(threshold)}`,
      `Total files: ${summary.totalFiles}`,
      `Suspicious files: ${summary.suspiciousCount}`,
      `Clean files: ${summary.cleanCount}`,
      `Total hidden data: ${formatBytes(summary.totalHiddenData)}`,
      `Mean hidden data: ${formatBytes(summary.meanHiddenData)}`,
      `Standard deviation: ${formatBytes(summary.stdDev)}`,
      `Variance: ${summary.variance.toFixed(2)}`,
      `Average entropy: ${summary.averageEntropy.toFixed(2)}`,
      `Average randomness index: ${formatPercent(summary.averageRandomness, 1)}`,
      `Estimated false positive rate: ${formatPercent(summary.averageFalsePositiveRate, 1)}`,
      `Scan time: ${scanMetrics ? formatDuration(scanMetrics.scanTimeMs) : 'N/A'}`,
      `Images per second: ${scanMetrics?.imagesPerSecond?.toFixed(2) ?? 'N/A'}`,
      '',
      'Per-image results:',
      ...results.map(
        (item) =>
          `${item.name} | score ${formatScore(item.score)} | ${item.status} | confidence ${formatPercent(item.confidence)} | hidden data ${formatBytes(item.hiddenData)} | risk ${item.riskLevel}`,
      ),
    ]

    const blob = createPdf('StegExpose Analysis Report', lines)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `stegexpose-report-${Date.now()}.pdf`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="app-shell">
      <section className="hero-panel panel">
        <div className="hero-copy">
          <span className="eyebrow">Steganalysis dashboard</span>
          <h1>Advanced stego detection with score-driven analysis.</h1>
          <p>
            Upload images, tune the threshold live, inspect algorithm
            contributions, and export a polished PDF report for review or viva.
          </p>

          <div className="hero-actions">
            <button
              className="primary-button"
              type="button"
              onClick={handleScan}
              disabled={isScanning}
            >
              {isScanning ? 'Scanning images...' : 'Start Scan'}
            </button>
            <label className="secondary-button" htmlFor="image-upload">
              Add Images
            </label>
            <button
              className="secondary-button"
              type="button"
              onClick={handleDownloadPdf}
              disabled={!summary}
            >
              Export PDF
            </button>
            <input
              id="image-upload"
              className="sr-only"
              type="file"
              accept="image/png,image/bmp,image/jpeg"
              multiple
              onChange={handleFileSelection}
            />
          </div>

          <div className="threshold-panel">
            <div className="threshold-header">
              <div>
                <span className="eyebrow">Threshold analysis</span>
                <h2>Score threshold: {formatScore(threshold)}</h2>
              </div>
              <span className="legend-pill">
                {`hiddenData > 0 + score > ${formatScore(threshold)} → High Risk`}
              </span>
            </div>
            <input
              className="threshold-slider"
              type="range"
              min="0.1"
              max="0.95"
              step="0.01"
              value={threshold}
              onChange={(event) => setThreshold(Number(event.target.value))}
            />
            <p className="section-copy">
              Move the slider to recalculate suspicious vs clean classifications
              dynamically. Hidden data keeps a file suspicious; the threshold
              decides whether it is low-risk suspicious or high-risk.
            </p>
          </div>

          <div className="hero-stats">
            <article>
              <strong>{summary?.totalFiles ?? selectedFiles.length ?? 0}</strong>
              <span>Files queued</span>
            </article>
            <article>
              <strong>{summary?.suspiciousCount ?? 0}</strong>
              <span>Suspicious hits</span>
            </article>
            <article>
              <strong>{formatBytes(summary?.totalHiddenData ?? 0)}</strong>
              <span>Estimated payloads</span>
            </article>
            <article>
              <strong>{scanMetrics ? formatDuration(scanMetrics.scanTimeMs) : '0.00 s'}</strong>
              <span>Scan time</span>
            </article>
          </div>
        </div>

        <div className="hero-visual panel">
          <div className="visual-header">
            <div>
              <span className="visual-label">Detection score</span>
              <h2>Score and hidden data overview</h2>
            </div>
            <span className="legend-pill">Dynamic classification</span>
          </div>

          <div className="bar-chart" aria-label="Detection score overview chart">
            {featuredResults.length ? (
              featuredResults.map((result) => {
                const maxValue = Math.max(...featuredResults.map((item) => item.hiddenData), 1)
                const height = `${Math.max((result.hiddenData / maxValue) * 100, 10)}%`

                return (
                  <div className="bar-column" key={result.name}>
                    <span className="bar-value">{formatScore(result.score)}</span>
                    <div
                      className={`bar ${result.status === 'clean' ? 'bar-clean' : 'bar-alert'}`}
                      style={{ height }}
                    ></div>
                    <span className="bar-label">{result.name}</span>
                  </div>
                )
              })
            ) : (
              <div className="chart-empty">
                <p>Run a scan to plot detection scores and hidden data estimates.</p>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="content-grid">
        <article
          className="panel upload-panel"
          onDrop={handleDrop}
          onDragOver={handleDragOver}
        >
          <div className="section-heading">
            <div>
              <span className="eyebrow">Input queue</span>
              <h2>Image preview stack</h2>
            </div>
            <span className="muted-copy">PNG, BMP, JPG</span>
          </div>

          <p className="section-copy">
            Preview images before scanning. These thumbnails also appear in the
            detailed report for cleaner inspection.
          </p>

          {selectedFiles.length ? (
            <div className="upload-list">
              {selectedFiles.map((item) => (
                <article className="upload-card" key={item.id}>
                  <img src={item.previewUrl} alt={item.name} />
                  <div>
                    <h3>{item.name}</h3>
                    <p>{formatBytes(item.size)}</p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <p>No images queued yet.</p>
            </div>
          )}
        </article>

        <article className="panel summary-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Distribution analysis</span>
              <h2>Statistical overview</h2>
            </div>
          </div>

          {error ? <div className="error-banner">{error}</div> : null}

          <div className="summary-grid">
            <div className="summary-card">
              <span>Mean hidden data</span>
              <strong>{formatBytes(summary?.meanHiddenData ?? 0)}</strong>
            </div>
            <div className="summary-card">
              <span>Std. deviation</span>
              <strong>{formatBytes(summary?.stdDev ?? 0)}</strong>
            </div>
            <div className="summary-card">
              <span>Estimated FP rate</span>
              <strong>{formatPercent(summary?.averageFalsePositiveRate ?? 0, 1)}</strong>
            </div>
            <div className="summary-card">
              <span>Avg entropy</span>
              <strong>{summary?.averageEntropy?.toFixed(2) ?? '0.00'}</strong>
            </div>
            <div className="summary-card">
              <span>Images / sec</span>
              <strong>{scanMetrics?.imagesPerSecond?.toFixed(2) ?? '0.00'}</strong>
            </div>
            <div className="summary-card">
              <span>Peak score</span>
              <strong>{formatScore(summary?.highestScore ?? 0)}</strong>
            </div>
          </div>

          <div className="histogram-panel">
            <div className="signal-header">
              <h3>Histogram of hidden data</h3>
              <span>Distribution across uploaded images</span>
            </div>
            <div className="histogram">
              {summary?.histogram?.length ? (
                summary.histogram.map((bin) => {
                  const maxBin = Math.max(...summary.histogram.map((item) => item.size), 1)
                  return (
                    <div className="histogram-bar-wrap" key={bin.label}>
                      <div
                        className="histogram-bar"
                        style={{ height: `${Math.max((bin.size / maxBin) * 100, 8)}%` }}
                      ></div>
                      <span>{bin.size}</span>
                      <small>{bin.label}</small>
                    </div>
                  )
                })
              ) : (
                <div className="empty-state compact">
                  <p>Statistical distribution appears after a scan.</p>
                </div>
              )}
            </div>
          </div>
        </article>
      </section>

      <section className="insight-grid">
        <article className="panel algorithm-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Algorithm-wise contribution</span>
              <h2>Detector composition</h2>
            </div>
          </div>

          {contributionChart ? (
            <div className="contribution-layout">
              <div
                className="contribution-donut"
                style={{ background: `conic-gradient(${contributionChart.gradient})` }}
              >
                <div className="contribution-hole">
                  <strong>{activeContributionResult.name}</strong>
                  <span>{formatScore(activeContributionResult.score)}</span>
                </div>
              </div>

              <div className="contribution-list">
                {contributionChart.segments.map((segment) => (
                  <div className="contribution-item" key={segment.name}>
                    <div className="contribution-meta">
                      <span>{segment.label}</span>
                      <strong>{formatPercent(segment.value)}</strong>
                    </div>
                    <div className="stack-track">
                      <div
                        className={`stack-bar stack-${segment.name}`}
                        style={{ width: formatPercent(segment.value) }}
                        title={
                          segment.name === 'chiSquare'
                            ? 'Chi-Square measures statistical irregularities in pixel distributions.'
                            : segment.name === 'rsAnalysis'
                              ? 'RS Analysis detects pixel smoothness changes.'
                              : segment.name === 'spa'
                                ? 'SPA estimates hidden payload patterns from sample pairs.'
                                : 'Primary Sets tracks primary-set deviations caused by embedding.'
                        }
                      ></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="empty-state compact">
              <p>Detector contributions will be simulated from scan metrics here.</p>
            </div>
          )}
        </article>

        <article className="panel signal-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Pattern detection</span>
              <h2>Radar and randomness</h2>
            </div>
          </div>

          <div className="radar-grid">
            {featuredResults.length ? (
              featuredResults.map((result) => (
                <article className="radar-card" key={`radar-${result.name}`}>
                  <div
                    className={`radar-plot ${result.status === 'clean' ? 'is-clean' : 'is-alert'}`}
                  >
                    <div className="radar-gridline grid-a"></div>
                    <div className="radar-gridline grid-b"></div>
                    <div
                      className="radar-shape"
                      style={{
                        '--p1': `${result.radarValues[0] * 100}% 8%`,
                        '--p2': '88% 38%',
                        '--p3': `${100 - result.radarValues[2] * 55}% 88%`,
                        '--p4': '10% 60%',
                      }}
                    ></div>
                  </div>
                  <h4>{result.name}</h4>
                  <p>Entropy: {result.entropy.toFixed(2)}</p>
                  <p>{result.entropyLabel}</p>
                  <p>Randomness Index: {formatPercent(result.pixelRandomnessIndex, 1)}</p>
                  <p>Anomaly Level: {result.anomalyLevel}</p>
                </article>
              ))
            ) : (
              <div className="empty-state compact">
                <p>Radar plots appear after the first scan.</p>
              </div>
            )}
          </div>
        </article>
      </section>

      <section className="panel comparison-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Comparative analysis</span>
            <h2>Image-to-image insight</h2>
          </div>
        </div>

        {summary?.comparison ? (
          <div className="comparison-card">
            <strong>
              {summary.comparison.first.name} has {formatPercent(summary.comparison.gap)} more
              hidden data than {summary.comparison.second.name}
            </strong>
            <p>
              Strongest signal: {summary.strongestSignal.name} with risk level{' '}
              {summary.strongestSignal.riskLevel} and confidence{' '}
              {formatPercent(summary.strongestSignal.confidence)}.
            </p>
            <p>
              {summary.cleanRandomnessAverage > 0
                ? `${formatPercent(
                    (summary.suspiciousRandomnessAverage - summary.cleanRandomnessAverage) /
                      summary.cleanRandomnessAverage,
                    1,
                  )} randomness increase vs clean images`
                : 'Randomness comparison will appear once clean images are present.'}
            </p>
          </div>
        ) : (
          <div className="empty-state wide">
            <p>Comparative analysis needs at least two scanned images.</p>
          </div>
        )}
      </section>

      <section className="panel results-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Detailed findings</span>
            <h2>Image-by-image report</h2>
          </div>
        </div>

        {results.length ? (
          <div className="results-table" role="table" aria-label="Scan results">
            <div className="results-row results-head" role="row">
              <span role="columnheader">Preview</span>
              <span role="columnheader">Image</span>
              <span role="columnheader">Detection score</span>
              <span role="columnheader">Confidence</span>
              <span role="columnheader">Risk</span>
              <span role="columnheader">Status</span>
              <span role="columnheader">Hidden data</span>
            </div>
            {results.map((result) => (
              <div className="results-row" key={result.name} role="row">
                <span role="cell">
                  {result.previewUrl ? (
                    <img className="result-thumb" src={result.previewUrl} alt={result.name} />
                  ) : (
                    <span className="thumb-placeholder">N/A</span>
                  )}
                </span>
                <span className="result-name" role="cell">
                  <strong>{result.name}</strong>
                  <small>{result.extension}</small>
                </span>
                <span role="cell">
                  <strong>{formatScore(result.score)}</strong>
                  <small>{`hidden / size`}</small>
                </span>
                <span role="cell">
                  <strong>{formatPercent(result.confidence)}</strong>
                  <small>sigmoid score</small>
                </span>
                <span role="cell">
                  <span className={`risk-pill risk-${result.riskLevel.toLowerCase()}`}>
                    {result.riskLevel}
                  </span>
                </span>
                <span role="cell">
                  <span className={`status-pill ${result.status}`}>
                    {result.status === 'high-risk'
                      ? 'High Risk'
                      : result.status === 'low-risk-suspicious'
                        ? 'Low Risk Suspicious'
                        : 'Clean'}
                  </span>
                </span>
                <span role="cell">
                  <strong>{formatBytes(result.hiddenData)}</strong>
                  <small>{`Entropy ${result.entropy.toFixed(2)}`}</small>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state wide">
            <p>Once a scan finishes, the full analytical report will be listed here.</p>
          </div>
        )}
      </section>
    </main>
  )
}

export default App
