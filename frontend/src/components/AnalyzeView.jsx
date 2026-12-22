import React, { useRef, useState } from 'react'
import { AlertCircle, ArrowUpRight, FileVideo, Loader2, Paperclip, Trash2, Upload } from 'lucide-react'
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
      setError(`Unsupported format "${ext}". Expected MP4, MOV, or AVI.`)
      return
    }
    const maxMb = config?.max_upload_mb || 250
    if (file.size === 0) {
      setError('Selected file is empty (0 bytes).')
      return
    }
    if (file.size > maxMb * 1024 * 1024) {
      setError(`File exceeds ${maxMb} MB upload limit.`)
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
      setError('Select an MP4, MOV, or AVI video file first.')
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
    <div className="space-y-6">
      {/* Compact Workspace Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#22252a] pb-4">
        <div>
          <h1 className="text-[18px] font-semibold tracking-tight text-[#f1f2f4]">Video Ingestion</h1>
          <p className="text-[13px] text-[#848a94] mt-0.5">
            Upload drone or perimeter footage for OpenCV frame extraction, YOLOv8n detection, and SQLite indexing.
          </p>
        </div>
        <div className="font-mono text-[11px] text-[#6d7480]">
          MP4 · MOV · AVI &nbsp;|&nbsp; MAX {config?.max_upload_mb || 250} MB
        </div>
      </div>

      {/* Live Job Bar */}
      {activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing') && (
        <div className="panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#f1f2f4]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9ca3af]" />
              Processing <span className="font-mono text-[#d0d3d9]">{activeJob.name}</span>
            </div>
            <span className="font-mono text-[12px] text-[#d0d3d9] tabular">{activeJob.progress_pct}%</span>
          </div>
          <div className="w-full h-1 bg-[#22252a] overflow-hidden rounded-sm">
            <div
              className="h-full bg-[#e6e7ea] transition-all duration-300"
              style={{ width: `${Math.max(4, activeJob.progress_pct)}%` }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-[#757c87] tabular">
            <span>{activeJob.status_message}</span>
            <span>
              {activeJob.duration_sec > 0 ? `${formatDuration(activeJob.duration_sec)} · ` : ''}
              {activeJob.processed_frames}/{activeJob.extracted_frames || '—'} frames
            </span>
          </div>
        </div>
      )}

      {activeJob && activeJob.status === 'failed' && (
        <div className="rounded border border-[#5c1e24] bg-[#2a1215] px-4 py-3 text-[12px] text-[#f87171] flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-medium">Failed: {activeJob.name}.</span>{' '}
            <span className="text-[#fca5a5]/90">{activeJob.error_message || activeJob.status_message}</span>
          </div>
        </div>
      )}

      {/* Asymmetric Two-Column Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Ingestion Form */}
        <form onSubmit={handleSubmit} className="lg:col-span-5 panel divide-y divide-[#22252a]">
          <div className="px-4 py-3 flex items-center justify-between">
            <span className="meta-label">New Analysis Job</span>
            <span className="font-mono text-[10px] text-[#6d7480]">LOCAL YOLOV8N</span>
          </div>

          <div className="p-4 space-y-4">
            {/* Compact utilitarian dropzone */}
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
              className={`rounded border border-dashed px-4 py-7 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-[#8a9099] bg-[#1a1d21]'
                  : videoFile
                  ? 'border-[#4b5563] bg-[#0e1013]'
                  : 'border-[#2e333b] hover:border-[#4c535f] bg-[#0c0d0f]'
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
                  <FileVideo className="w-5 h-5 mx-auto text-[#e6e7ea]" />
                  <div className="text-[13px] font-medium text-[#f1f2f4] truncate px-2">{videoFile.name}</div>
                  <div className="font-mono text-[11px] text-[#757c87] tabular">
                    {(videoFile.size / (1024 * 1024)).toFixed(2)} MB · Click to change
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Upload className="w-5 h-5 mx-auto text-[#757c87]" />
                  <div className="text-[13px] text-[#d0d3d9]">
                    Drop video file or <span className="underline underline-offset-2 text-[#f1f2f4]">browse</span>
                  </div>
                  <div className="font-mono text-[10px] text-[#616772]">.mp4, .mov, .avi</div>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block meta-label mb-1">Session Label</label>
                <input
                  type="text"
                  value={sessionName}
                  onChange={(e) => setSessionName(e.target.value)}
                  placeholder="Optional — defaults to filename"
                  className="w-full field"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block meta-label mb-1">Frame Interval</label>
                  <select
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(e.target.value)}
                    className="w-full field"
                  >
                    <option value="0.5">0.5 sec</option>
                    <option value="1">1 sec</option>
                    <option value="2">2 sec</option>
                    <option value="3">3 sec</option>
                    <option value="5">5 sec</option>
                    <option value="10">10 sec</option>
                  </select>
                </div>
                <div>
                  <label className="block meta-label mb-1">Restricted Zone</label>
                  <select
                    value={restrictedRegion}
                    onChange={(e) => setRestrictedRegion(e.target.value)}
                    className="w-full field"
                  >
                    {regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label.replace(' (no restricted region)', '').replace(' of frame', '')}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Telemetry Attach */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="min-w-0">
                  <div className="meta-label">Telemetry (optional)</div>
                  <div className="text-[11px] text-[#6d7480] truncate">
                    {telemetryFile ? telemetryFile.name : 'CSV/JSON · omit for video-only'}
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2a2e35] bg-[#16191e] hover:bg-[#1e2228] text-[11px] text-[#d0d3d9] transition-colors"
                  >
                    <Paperclip className="w-3 h-3" />
                    {telemetryFile ? 'Replace' : 'Attach'}
                  </button>
                  {telemetryFile && (
                    <button
                      type="button"
                      onClick={() => {
                        setTelemetryFile(null)
                        if (telemInputRef.current) telemInputRef.current.value = ''
                      }}
                      className="text-[11px] text-[#757c87] hover:text-[#e6e7ea]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            {error && (
              <div className="rounded border border-[#5c1e24] bg-[#2a1215] px-3 py-2 text-[12px] text-[#f87171]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !videoFile}
              className="w-full py-2 rounded bg-[#f1f2f4] hover:bg-white text-[#0c0d0f] text-[13px] font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
            >
              {submitting ? 'Uploading...' : 'Process Video'}
            </button>
          </div>
        </form>

        {/* Right: Processed Sessions Ledger */}
        <div className="lg:col-span-7 panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#22252a] flex items-center justify-between">
            <span className="meta-label">Indexed Sessions</span>
            <span className="font-mono text-[11px] text-[#757c87] tabular">{sessions.length} total</span>
          </div>

          {sessions.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-1">
              <div className="text-[13px] text-[#a6acb6]">No video sessions indexed yet.</div>
              <div className="text-[12px] text-[#616772]">
                Upload a video on the left to extract frames and generate evidence.
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px] border-collapse">
                <thead className="bg-[#0e1013] border-b border-[#22252a]">
                  <tr className="meta-label">
                    <th className="py-2.5 px-4 font-normal">Session</th>
                    <th className="py-2.5 px-3 font-normal">Duration</th>
                    <th className="py-2.5 px-3 font-normal">Frames</th>
                    <th className="py-2.5 px-3 font-normal">Alerts</th>
                    <th className="py-2.5 px-3 font-normal">Source</th>
                    <th className="py-2.5 px-4 font-normal text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e2126]">
                  {sessions.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => onOpenSession(s.id)}
                      className="cursor-pointer hover:bg-[#171a1f] transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="text-[#f1f2f4] font-medium truncate max-w-[200px]">{s.name}</div>
                        <div className="font-mono text-[10px] text-[#6d7480] truncate max-w-[200px] mt-0.5">
                          {s.filename}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular text-[#a6acb6] whitespace-nowrap">
                        {formatDuration(s.duration_sec)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular text-[#a6acb6] whitespace-nowrap">
                        {s.processed_frames}
                      </td>
                      <td className="py-3 px-3 font-mono tabular whitespace-nowrap">
                        {s.status === 'failed' ? (
                          <span className="text-[#f87171]">failed</span>
                        ) : s.status !== 'completed' ? (
                          <span className="text-[#a6acb6]">{s.progress_pct}%</span>
                        ) : s.alert_count > 0 ? (
                          <span className="text-[#fb923c]">{s.alert_count}</span>
                        ) : (
                          <span className="text-[#6d7480]">0</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-[#757c87] whitespace-nowrap">
                        {s.has_telemetry ? 'telemetry' : 'video-only'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <span className="text-[#a6acb6] hover:text-[#f1f2f4]">
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onDeleteSession(s.id)
                            }}
                            title="Delete session"
                            className="p-1 text-[#5d636e] hover:text-[#f87171] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
