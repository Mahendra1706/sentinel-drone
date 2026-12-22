import React, { useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileVideo,
  Film,
  Loader2,
  MapPin,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { api, formatDuration } from '../api'

export default function AnalyzeView({
  config,
  sessions,
  activeJob,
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
  const [restrictedRegion, setRestrictedRegion] = useState('none')
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const regions = config?.restricted_regions || [{ id: 'none', label: 'None' }]

  const pickVideo = (file) => {
    setError(null)
    if (!file) return
    const ext = `.${file.name.split('.').pop()?.toLowerCase()}`
    if (!['.mp4', '.mov', '.avi'].includes(ext)) {
      setError(`Unsupported file type "${ext}". Please upload an MP4, MOV, or AVI video.`)
      return
    }
    const maxMb = config?.max_upload_mb || 250
    if (file.size === 0) {
      setError('Selected video file is empty (0 bytes).')
      return
    }
    if (file.size > maxMb * 1024 * 1024) {
      setError(`Video exceeds the ${maxMb} MB upload limit.`)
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
      setError('Select a video file (MP4, MOV, or AVI) before analyzing.')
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
      fd.append('restricted_region', restrictedRegion)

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
    <div className="max-w-3xl mx-auto space-y-10">
      {/* Focused Hero */}
      <div className="text-center space-y-3 pt-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-medium border border-sky-400/25 bg-sky-500/[0.07] text-sky-300">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
          YOLOv8n Detection · Temporal Tracking · Gemini Frame Q&amp;A
        </div>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white">
          Turn drone footage into{' '}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-300 via-zinc-100 to-zinc-300">
            searchable security evidence
          </span>
        </h1>
        <p className="text-sm sm:text-[15px] text-zinc-400 max-w-xl mx-auto leading-relaxed">
          Upload any MP4, MOV, or AVI clip. Sentinel extracts frames with OpenCV, tracks people and vehicles, flags rule-based anomalies, and answers timestamped questions with visual proof.
        </p>
      </div>

      {/* Live Job Progress */}
      {activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing') && (
        <div className="card p-5 space-y-3.5 border-sky-400/30">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-medium text-white">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
              Analyzing <span className="text-sky-200">“{activeJob.name}”</span>
            </div>
            <span className="font-mono text-xs text-sky-300 tabular">{activeJob.progress_pct}%</span>
          </div>
          <div className="w-full h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-sky-400 to-indigo-400 transition-all duration-300 rounded-full"
              style={{ width: `${Math.max(4, activeJob.progress_pct)}%` }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-zinc-400 font-mono tabular">
            <span>{activeJob.status_message}</span>
            <span>
              {activeJob.duration_sec > 0 ? `${formatDuration(activeJob.duration_sec)} · ` : ''}
              {activeJob.processed_frames}/{activeJob.extracted_frames || '—'} frames
            </span>
          </div>
        </div>
      )}

      {activeJob && activeJob.status === 'failed' && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-200 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <div>
            <div className="font-medium">Processing failed for “{activeJob.name}”</div>
            <div className="text-xs text-rose-200/80 mt-0.5">{activeJob.error_message || activeJob.status_message}</div>
          </div>
        </div>
      )}

      {/* Primary Upload Card */}
      <form onSubmit={handleSubmit} className="card p-5 sm:p-6 space-y-5">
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
          className={`relative rounded-xl border border-dashed p-9 text-center cursor-pointer transition-all ${
            dragging
              ? 'border-sky-400 bg-sky-500/[0.06]'
              : videoFile
              ? 'border-emerald-500/40 bg-emerald-500/[0.04]'
              : 'border-white/[0.14] hover:border-white/[0.28] bg-[#080b10]'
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
            <div className="space-y-2">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-300">
                <FileVideo className="w-5 h-5" />
              </div>
              <div className="text-sm font-medium text-white">{videoFile.name}</div>
              <div className="text-xs text-zinc-400 font-mono tabular">
                {(videoFile.size / (1024 * 1024)).toFixed(2)} MB · Click to replace video
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="w-11 h-11 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center mx-auto text-zinc-300">
                <UploadCloud className="w-5 h-5" />
              </div>
              <div className="text-sm font-medium text-zinc-100">
                Drop your drone video here, or <span className="text-sky-300 underline underline-offset-4">browse files</span>
              </div>
              <div className="text-xs text-zinc-500">
                MP4, MOV, or AVI · Up to {config?.max_upload_mb || 250} MB
              </div>
            </div>
          )}
        </div>

        {/* Clean 3-column Essentials */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Session Name</label>
            <input
              type="text"
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="e.g. North Gate Patrol"
              className="w-full input-field"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400 mb-1.5">
              <Clock className="w-3 h-3" /> Sampling Interval
            </label>
            <select
              value={intervalSec}
              onChange={(e) => setIntervalSec(e.target.value)}
              className="w-full input-field"
            >
              <option value="0.5">Every 0.5 sec (high detail)</option>
              <option value="1">Every 1 sec</option>
              <option value="2">Every 2 sec (recommended)</option>
              <option value="3">Every 3 sec</option>
              <option value="5">Every 5 sec (fast)</option>
              <option value="10">Every 10 sec</option>
            </select>
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400 mb-1.5">
              <MapPin className="w-3 h-3" /> Restricted Zone
            </label>
            <select
              value={restrictedRegion}
              onChange={(e) => setRestrictedRegion(e.target.value)}
              className="w-full input-field"
            >
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Subtle Optional Telemetry Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#080b10] border border-white/[0.06]">
          <div className="text-xs text-zinc-400">
            <span className="text-zinc-200 font-medium">Optional Telemetry</span>{' '}
            <span className="text-zinc-500">· CSV/JSON (`timestamp_sec, lat, lon, altitude_m`)</span>
          </div>
          <div className="flex items-center gap-2">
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
              className="px-3 py-1 rounded-md text-xs font-medium border border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] transition-colors"
            >
              {telemetryFile ? telemetryFile.name : 'Attach file'}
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
                Clear
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !videoFile}
          className="w-full py-3 rounded-xl text-sm font-semibold bg-white hover:bg-zinc-100 text-zinc-950 transition-all shadow-[0_1px_20px_rgba(255,255,255,0.12)] disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Uploading & starting analysis...
            </>
          ) : (
            <>
              Analyze Video
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {/* Recent Sessions */}
      {sessions.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Processed Videos ({sessions.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {sessions.map((s) => (
              <div
                key={s.id}
                onClick={() => onOpenSession(s.id)}
                className="card p-4 cursor-pointer hover:border-white/[0.18] hover:bg-[#111620] transition-all group flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-sm font-medium text-white truncate">{s.name}</span>
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 mt-1 truncate">
                      {s.filename}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {s.status === 'completed' && <CheckCircle2 className="w-4 h-4 text-emerald-400/90" />}
                    {s.status === 'failed' && <AlertCircle className="w-4 h-4 text-rose-400" />}
                    {s.status === 'processing' && <Loader2 className="w-4 h-4 animate-spin text-sky-400" />}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteSession(s.id)
                      }}
                      title="Delete session"
                      className="p-1 rounded-md text-zinc-600 hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover:opacity-100 transition-all"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06] text-[11px] font-mono tabular text-zinc-400">
                  <span>
                    {formatDuration(s.duration_sec)} · {s.processed_frames} frames · {s.total_detections} det
                  </span>
                  {s.alert_count > 0 ? (
                    <span className="text-orange-300">{s.alert_count} alert{s.alert_count === 1 ? '' : 's'}</span>
                  ) : (
                    <span className="text-emerald-400/80">Clear</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
