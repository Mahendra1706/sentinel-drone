import React, { useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Eye, EyeOff, FileVideo, KeyRound, Loader2, Trash2, Upload } from 'lucide-react'
import { api, formatDuration } from '../api'

export default function AnalyzeView({
  config,
  sessions,
  activeJob,
  providerKeys,
  setProviderKeys,
  onStartJob,
  onOpenSession,
  onDeleteSession,
}) {
  const videoInputRef = useRef(null)
  const telemInputRef = useRef(null)

  const [videoFile, setVideoFile] = useState(null)
  const [telemetryFile, setTelemetryFile] = useState(null)
  const [sessionName, setSessionName] = useState('')
  const [intervalSec, setIntervalSec] = useState('2')
  const [confidence, setConfidence] = useState('0.40')
  const [perceptionMode, setPerceptionMode] = useState('yolov8n')
  const [restrictedRegion, setRestrictedRegion] = useState('none')
  const [showKey, setShowKey] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const models = config?.models || {}
  const regions = config?.restricted_regions || [{ id: 'none', label: 'None (no restricted region)' }]
  const needsApiKey = perceptionMode === 'gemini' || perceptionMode === 'openai'
  const serverHasKey = needsApiKey ? Boolean(models[perceptionMode]?.configured) : false
  const currentApiKey = needsApiKey ? (providerKeys?.[perceptionMode] || '') : ''

  const pickVideo = (file) => {
    setError(null)
    if (!file) return
    const ext = `.${file.name.split('.').pop()?.toLowerCase()}`
    if (!['.mp4', '.mov', '.avi'].includes(ext)) {
      setError(`Unsupported file type "${ext}". Upload an MP4, MOV, or AVI video.`)
      return
    }
    setVideoFile(file)
    if (!sessionName) {
      setSessionName(file.name.replace(/\.[^/.]+$/, ''))
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!videoFile) {
      setError('Select a video file (MP4, MOV, or AVI) before processing.')
      return
    }
    if (needsApiKey && !currentApiKey.trim() && !serverHasKey) {
      setError(`Enter your ${perceptionMode === 'gemini' ? 'Gemini' : 'OpenAI'} API key, or switch to YOLOv8n Local.`)
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.append('video', videoFile)
      if (telemetryFile) fd.append('telemetry', telemetryFile)
      if (sessionName.trim()) fd.append('session_name', sessionName.trim())
      fd.append('sample_interval_sec', intervalSec)
      fd.append('confidence_threshold', confidence)
      fd.append('perception_mode', perceptionMode)
      fd.append('restricted_region', restrictedRegion)
      if (needsApiKey && currentApiKey.trim()) {
        fd.append('api_key', currentApiKey.trim())
      }

      const session = await api.analyzeVideo(fd)
      setVideoFile(null)
      setTelemetryFile(null)
      setSessionName('')
      if (videoInputRef.current) videoInputRef.current.value = ''
      if (telemInputRef.current) telemInputRef.current.value = ''
      onStartJob(session)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      <div>
        <h1 className="text-xl font-semibold text-zinc-100 tracking-tight">Analyze Drone Video</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Upload an unseen MP4, MOV, or AVI video. Sentinel extracts frames with OpenCV, runs real object detection and temporal tracking, logs alerts, and indexes evidence in SQLite.
        </p>
      </div>

      {/* Active Job Progress */}
      {activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing') && (
        <div className="surface p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-medium text-zinc-100">
              <Loader2 className="w-4 h-4 animate-spin text-zinc-300" />
              Processing “{activeJob.name}”
            </div>
            <span className="font-mono text-xs text-zinc-300">{activeJob.progress_pct}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#0b0d11] rounded-full overflow-hidden border border-[#232936]">
            <div
              className="h-full bg-zinc-200 transition-all duration-300"
              style={{ width: `${Math.max(4, activeJob.progress_pct)}%` }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-zinc-400 font-mono">
            <span>{activeJob.status_message}</span>
            <span>
              {activeJob.duration_sec > 0 ? `${formatDuration(activeJob.duration_sec)} · ` : ''}
              {activeJob.processed_frames}/{activeJob.extracted_frames || '—'} frames
            </span>
          </div>
        </div>
      )}

      {activeJob && activeJob.status === 'failed' && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-medium">Processing failed for “{activeJob.name}”</div>
            <div className="text-xs text-red-200/90 mt-1">{activeJob.error_message || activeJob.status_message}</div>
          </div>
        </div>
      )}

      {/* Upload Form */}
      <form onSubmit={handleSubmit} className="surface p-6 space-y-5">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            pickVideo(e.dataTransfer.files?.[0])
          }}
          onClick={() => videoInputRef.current?.click()}
          className={`border border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-zinc-300 bg-zinc-800/40'
              : videoFile
              ? 'border-zinc-500 bg-[#0d1016]'
              : 'border-[#303848] hover:border-zinc-500 bg-[#0b0d11]'
          }`}
        >
          <input
            ref={videoInputRef}
            type="file"
            accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
            className="hidden"
            onChange={(e) => pickVideo(e.target.files?.[0])}
          />
          {videoFile ? (
            <div className="space-y-1">
              <FileVideo className="w-7 h-7 mx-auto text-zinc-200" />
              <div className="text-sm font-medium text-zinc-100">{videoFile.name}</div>
              <div className="text-xs text-zinc-400 font-mono">
                {(videoFile.size / (1024 * 1024)).toFixed(2)} MB · Click to change file
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Upload className="w-7 h-7 mx-auto text-zinc-400" />
              <div className="text-sm font-medium text-zinc-200">
                Drop a video file here, or click to browse
              </div>
              <div className="text-xs text-zinc-500">
                MP4, MOV, or AVI (max {config?.max_upload_mb || 250} MB)
              </div>
            </div>
          )}
        </div>

        {/* Optional Telemetry */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 pb-2 border-b border-[#232936]">
          <div>
            <div className="text-xs font-medium text-zinc-200">Optional Telemetry (CSV or JSON)</div>
            <div className="text-xs text-zinc-500 mt-0.5">
              Expected columns: <code className="font-mono text-zinc-400">timestamp_sec, lat, lon, altitude_m</code>. If omitted, analysis is strictly video-only.
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={telemInputRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => setTelemetryFile(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => telemInputRef.current?.click()}
              className="px-3 py-1.5 text-xs rounded-md border border-[#2a3140] bg-[#0b0d11] text-zinc-200 hover:border-zinc-400"
            >
              {telemetryFile ? telemetryFile.name : 'Attach telemetry'}
            </button>
            {telemetryFile && (
              <button
                type="button"
                onClick={() => {
                  setTelemetryFile(null)
                  if (telemInputRef.current) telemInputRef.current.value = ''
                }}
                className="text-xs text-zinc-500 hover:text-zinc-200"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        {/* Config Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Session Label</label>
            <input
              type="text"
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="e.g. Gate Perimeter Clip"
              className="w-full input-dark"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Detection Model</label>
            <select
              value={perceptionMode}
              onChange={(e) => setPerceptionMode(e.target.value)}
              className="w-full input-dark"
            >
              <option value="yolov8n">
                YOLOv8n Local (OpenCV DNN){models.local_yolov8?.available ? '' : ' — model missing'}
              </option>
              <option value="gemini">
                Gemini Vision API {models.gemini?.configured ? '(server key set)' : '(API key required)'}
              </option>
              <option value="openai">
                OpenAI Vision API {models.openai?.configured ? '(server key set)' : '(API key required)'}
              </option>
            </select>
          </div>

          {needsApiKey && (
            <div className="sm:col-span-2 rounded-md border border-[#2a3140] bg-[#0b0d11] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                  <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
                  {perceptionMode === 'gemini' ? 'Gemini API Key' : 'OpenAI API Key'}
                  {serverHasKey && <span className="text-[11px] font-normal text-zinc-500">(optional — server key configured)</span>}
                </label>
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <input
                type={showKey ? 'text' : 'password'}
                value={currentApiKey}
                onChange={(e) =>
                  setProviderKeys((prev) => ({ ...prev, [perceptionMode]: e.target.value }))
                }
                placeholder={perceptionMode === 'gemini' ? 'AIza...' : 'sk-...'}
                autoComplete="off"
                className="w-full input-dark font-mono text-xs"
              />
              <p className="text-[11px] text-zinc-500">
                Kept only in memory for this browser session and never written to SQLite or disk.
              </p>
            </div>
          )}
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Frame Sampling Interval</label>
            <select
              value={intervalSec}
              onChange={(e) => setIntervalSec(e.target.value)}
              className="w-full input-dark"
            >
              <option value="0.5">Every 0.5 seconds (detailed)</option>
              <option value="1">Every 1 second</option>
              <option value="2">Every 2 seconds (default)</option>
              <option value="3">Every 3 seconds</option>
              <option value="5">Every 5 seconds (fast)</option>
              <option value="10">Every 10 seconds</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Restricted Frame Zone (optional)</label>
            <select
              value={restrictedRegion}
              onChange={(e) => setRestrictedRegion(e.target.value)}
              className="w-full input-dark"
            >
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">
              Detection Confidence ({Math.round(Number(confidence) * 100)}%)
            </label>
            <input
              type="range"
              min="0.2"
              max="0.75"
              step="0.05"
              value={confidence}
              onChange={(e) => setConfidence(e.target.value)}
              className="w-full accent-zinc-200 mt-2"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !videoFile}
          className="w-full py-2.5 rounded-md text-sm font-medium bg-zinc-100 hover:bg-white text-zinc-950 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {submitting ? 'Uploading & starting analysis...' : 'Process Video'}
        </button>
      </form>

      {/* Previously Analyzed Videos */}
      <div className="space-y-3">
        <h2 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
          Processed Videos ({sessions.length})
        </h2>
        {sessions.length === 0 ? (
          <div className="surface p-6 text-center text-sm text-zinc-500">
            No videos processed yet. Upload a file above to begin.
          </div>
        ) : (
          <div className="surface divide-y divide-[#232936]">
            {sessions.map((s) => (
              <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#161b24] transition-colors">
                <button
                  type="button"
                  onClick={() => onOpenSession(s.id)}
                  className="text-left min-w-0 flex-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-zinc-100 truncate">{s.name}</span>
                    {s.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                    {s.status === 'failed' && <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />}
                    {s.status === 'processing' && <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-400 shrink-0" />}
                  </div>
                  <div className="text-xs font-mono text-zinc-500 mt-0.5 truncate">
                    {s.filename} · {formatDuration(s.duration_sec)} · {s.processed_frames} frames · {s.total_detections} detections · {s.has_telemetry ? 'telemetry' : 'video-only'}
                  </div>
                </button>
                <div className="flex items-center gap-3 shrink-0">
                  {s.alert_count > 0 && (
                    <span className="px-2 py-0.5 text-[11px] font-mono rounded bg-orange-500/15 text-orange-400 border border-orange-500/30">
                      {s.alert_count} alert{s.alert_count === 1 ? '' : 's'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenSession(s.id)}
                    className="text-xs text-zinc-300 hover:text-white underline underline-offset-2"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSession(s.id)}
                    title="Delete video session"
                    className="p-1 text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
