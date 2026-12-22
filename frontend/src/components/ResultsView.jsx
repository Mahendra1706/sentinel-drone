import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Maximize2,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { api, formatDuration, severityAccentBar, severityBadge } from '../api'

function groupFrameObservations(observations = []) {
  const map = new Map()
  for (const o of observations) {
    const key = `${o.label}|${o.in_restricted_zone ? '1' : '0'}`
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: o.label,
        count: 0,
        maxConf: o.confidence,
        inRestricted: Boolean(o.in_restricted_zone),
        activities: new Set(),
        tracks: [],
      })
    }
    const g = map.get(key)
    g.count += 1
    if (o.confidence > g.maxConf) g.maxConf = o.confidence
    if (o.activity && o.activity !== 'detected') g.activities.add(o.activity.replace('_', ' '))
    if (o.track_id && !g.tracks.includes(o.track_id)) g.tracks.push(o.track_id)
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count)
}

export default function ResultsView({ sessionId, onInspectFrame, onGoAnalyze }) {
  const videoRef = useRef(null)
  const [data, setData] = useState(null)
  const [selectedFrameNum, setSelectedFrameNum] = useState(null)
  const [variant, setVariant] = useState('annotated')
  const [q, setQ] = useState('')
  const [objectType, setObjectType] = useState('all')
  const [activity, setActivity] = useState('all')
  const [startSec, setStartSec] = useState('')
  const [endSec, setEndSec] = useState('')
  const [detectionsOnly, setDetectionsOnly] = useState(true)
  const [videoPlaybackError, setVideoPlaybackError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    setVideoPlaybackError(false)
  }, [sessionId])

  const hasFilters = Boolean(q.trim() || objectType !== 'all' || activity !== 'all' || startSec.trim() || endSec.trim())
  const clearFilters = () => {
    setQ('')
    setObjectType('all')
    setActivity('all')
    setStartSec('')
    setEndSec('')
  }

  const load = useCallback(async () => {
    if (!sessionId) return
    setLoading(true)
    try {
      const res = await api.getResults(sessionId, {
        q: q.trim(),
        object_type: objectType,
        activity,
        start_sec: startSec.trim(),
        end_sec: endSec.trim(),
      })
      setData(res)
      setSelectedFrameNum((prev) =>
        prev && res.frames.some((f) => f.frame_number === prev)
          ? prev
          : res.frames[0]?.frame_number || null
      )
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [sessionId, q, objectType, activity, startSec, endSec])

  useEffect(() => {
    const t = setTimeout(load, 150)
    return () => clearTimeout(t)
  }, [load])

  // Keep polling if user opened a session that is still processing
  useEffect(() => {
    if (!data?.session || (data.session.status !== 'queued' && data.session.status !== 'processing')) {
      return undefined
    }
    const iv = setInterval(load, 1000)
    return () => clearInterval(iv)
  }, [data?.session?.status, load])

  const jumpTo = (frameNumber, sec) => {
    setSelectedFrameNum(frameNumber)
    if (videoRef.current && sec != null) {
      videoRef.current.currentTime = Math.max(0, sec)
    }
  }

  const handleAlertStatus = async (alertId, status) => {
    try {
      await api.updateAlert(alertId, status)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  if (!sessionId) {
    return (
      <div className="card p-12 text-center space-y-4 max-w-lg mx-auto">
        <ShieldCheck className="w-8 h-8 text-zinc-500 mx-auto" />
        <p className="text-sm text-zinc-400">No processed video selected yet.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-white text-zinc-950 hover:bg-zinc-200 transition-colors"
        >
          Analyze a Video
        </button>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-200">
        {error}
      </div>
    )
  }

  if (!data) {
    return <div className="p-16 text-center text-sm text-zinc-500">Loading evidence workspace...</div>
  }

  const { session, summary, object_types, frames, events, alerts, stats } = data
  const visibleFrames = detectionsOnly ? frames.filter((f) => f.observations.length > 0) : frames
  const selectedFrame = frames.find((f) => f.frame_number === selectedFrameNum) || visibleFrames[0] || frames[0] || null
  const alertFrameSet = new Set(alerts.map((a) => a.frame_number))

  if (session.status === 'failed') {
    return (
      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-6 space-y-2">
        <div className="text-sm font-semibold text-rose-200">Analysis failed for “{session.name}”</div>
        <div className="text-xs text-rose-200/80">{session.error_message || session.status_message}</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Executive Header Card */}
      <div className="card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-white">{session.name}</h1>
              <span className="chip font-mono text-[10px]">YOLOv8n</span>
              <span className="chip font-mono text-[10px]">
                {session.has_telemetry
                  ? `Telemetry: ${stats.telemetry_matched_frames ?? 0}/${stats.total_frames} frames`
                  : 'Video-only'}
              </span>
            </div>
            <p className="text-sm text-zinc-300 leading-relaxed">{summary || 'No summary generated.'}</p>
          </div>
          <a
            href={api.exportCsvUrl(sessionId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>

        {/* Crisp Metric Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-white/[0.07] sm:divide-x sm:divide-white/[0.07]">
          {[
            ['Duration', formatDuration(session.duration_sec), 'text-white'],
            ['Frames Indexed', stats.total_frames, 'text-white'],
            ['Detections', stats.total_detections, 'text-white'],
            ['Unique Tracks', stats.unique_tracks, 'text-white'],
            ['Suspicion Alerts', stats.suspicion_alerts, stats.suspicion_alerts > 0 ? 'text-orange-400' : 'text-emerald-400'],
          ].map(([label, val, tone], idx) => (
            <div key={label} className={idx > 0 ? 'sm:pl-4' : ''}>
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-medium">{label}</div>
              <div className={`font-mono text-2xl font-semibold tabular mt-1 ${tone}`}>{val}</div>
            </div>
          ))}
        </div>

        {/* Object Filter Pills */}
        {object_types.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-zinc-500 mr-1">Filter class:</span>
            {object_types.map((ot) => {
              const active = objectType === ot.name
              return (
                <button
                  key={ot.name}
                  type="button"
                  onClick={() => setObjectType(active ? 'all' : ot.name)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono transition-all border ${
                    active
                      ? 'bg-white text-zinc-950 border-white font-semibold'
                      : 'bg-white/[0.03] text-zinc-300 border-white/[0.09] hover:border-white/[0.25]'
                  }`}
                >
                  {ot.name} · {ot.count}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Split Video Player + Evidence Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-200">Source Video</span>
            <span className="font-mono text-zinc-500 truncate max-w-[65%]">{session.filename}</span>
          </div>
          <div className="bg-[#040507] flex-1 flex items-center justify-center min-h-[220px]">
            {videoPlaybackError ? (
              <div className="p-6 text-center text-xs text-zinc-400 max-w-sm space-y-1.5">
                <div className="text-zinc-200 font-medium">Browser cannot decode this video codec inline</div>
                <div>
                  Sentinel successfully extracted and analyzed the frames with OpenCV. Use the Evidence Frame viewer and table to inspect every timestamp.
                </div>
              </div>
            ) : (
              <video
                ref={videoRef}
                src={api.videoUrl(sessionId)}
                controls
                onError={() => setVideoPlaybackError(true)}
                className="w-full max-h-80 object-contain"
              />
            )}
          </div>
          {/* Quick-jump detection marker bar */}
          {frames.length > 1 && session.duration_sec > 0 && (
            <div className="px-4 py-2.5 border-t border-white/[0.06] bg-[#0a0d13] space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                <span>Detection timeline (click marker to seek)</span>
                <span className="tabular">{formatDuration(session.duration_sec)}</span>
              </div>
              <div className="relative h-3 w-full rounded-full bg-white/[0.05] overflow-hidden">
                {frames.map((f) => {
                  const pct = Math.min(99, Math.max(0, (f.timestamp_sec / session.duration_sec) * 100))
                  const hasAlert = alertFrameSet.has(f.frame_number)
                  const hasDet = f.observations.length > 0
                  if (!hasDet && !hasAlert) return null
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => jumpTo(f.frame_number, f.timestamp_sec)}
                      title={`${f.timestamp_label} — ${f.scene_caption}`}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 bottom-0 w-1.5 -translate-x-1/2 rounded-sm transition-transform hover:scale-y-125 ${
                        hasAlert ? 'bg-orange-400' : 'bg-sky-400/75'
                      }`}
                    />
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className="card overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-200 font-mono tabular">
              {selectedFrame
                ? `Evidence F-${String(selectedFrame.frame_number).padStart(3, '0')} · ${selectedFrame.timestamp_label}`
                : 'Evidence Frame'}
            </span>
            {selectedFrame && (
              <div className="flex items-center gap-2">
                <div className="inline-flex p-0.5 rounded-lg bg-[#07090d] border border-white/[0.08] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVariant('annotated')}
                    className={`px-2.5 py-0.5 rounded-md transition-all ${
                      variant === 'annotated' ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    Annotated
                  </button>
                  <button
                    type="button"
                    onClick={() => setVariant('original')}
                    className={`px-2.5 py-0.5 rounded-md transition-all ${
                      variant === 'original' ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    Original
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectFrame(selectedFrame)}
                  title="Expand frame"
                  className="p-1 text-zinc-400 hover:text-white rounded hover:bg-white/[0.06]"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          {selectedFrame ? (
            <>
              <div
                className="bg-[#040507] flex items-center justify-center flex-1 min-h-[250px] max-h-80 cursor-zoom-in"
                onClick={() => onInspectFrame(selectedFrame)}
              >
                <img
                  src={api.frameUrl(sessionId, selectedFrame.frame_number, variant)}
                  alt={`Frame ${selectedFrame.frame_number}`}
                  className="max-h-80 w-auto object-contain"
                />
              </div>
              <div className="px-4 py-3 border-t border-white/[0.07] bg-[#0a0d13] text-xs space-y-1">
                <div className="text-zinc-100 font-medium">{selectedFrame.scene_caption}</div>
                <div className="font-mono text-[11px] text-zinc-500 tabular">
                  {selectedFrame.lat != null && selectedFrame.lon != null
                    ? `GPS ${selectedFrame.lat.toFixed(5)}, ${selectedFrame.lon.toFixed(5)}${selectedFrame.altitude_m != null ? ` · Alt ${selectedFrame.altitude_m.toFixed(1)}m` : ''}`
                    : 'No telemetry attached (video-only)'}
                </div>
              </div>
            </>
          ) : (
            <div className="p-12 text-center text-xs text-zinc-500">No frames match current filters.</div>
          )}
        </div>
      </div>

      {/* Security Alerts */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <AlertTriangle className={`w-4 h-4 ${alerts.length > 0 ? 'text-orange-400' : 'text-emerald-400'}`} />
            Security Alerts ({alerts.length})
          </h2>
          {alerts.length > 0 && (
            <span className="text-xs text-zinc-500 tabular">
              {stats.suspicion_alerts} potential suspicion
            </span>
          )}
        </div>

        {alerts.length === 0 ? (
          <div className="card p-5 flex items-center gap-3 text-sm text-zinc-300 border-emerald-500/20 bg-emerald-500/[0.03]">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="font-medium text-emerald-200">All clear — no suspicious activity detected</div>
              <div className="text-xs text-zinc-400 mt-0.5">
                All observed objects appeared routine under the configured security rules.
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {alerts.map((a) => (
              <div
                key={a.id}
                className={`card border-l-[3px] ${severityAccentBar(a.severity)} p-4 flex flex-col sm:flex-row gap-4`}
              >
                <button
                  type="button"
                  onClick={() => {
                    const f = frames.find((x) => x.frame_number === a.frame_number)
                    jumpTo(a.frame_number, a.timestamp_sec)
                    if (f) onInspectFrame(f)
                  }}
                  className="w-full sm:w-32 h-20 rounded-lg overflow-hidden border border-white/[0.1] bg-black shrink-0 hover:border-white/40 transition-colors"
                  title="Open supporting frame"
                >
                  <img
                    src={api.frameUrl(sessionId, a.frame_number, 'annotated')}
                    alt={`Alert frame ${a.frame_number}`}
                    className="w-full h-full object-cover"
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded-full ${severityBadge(a.severity)}`}>
                      {a.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() => jumpTo(a.frame_number, a.timestamp_sec)}
                      className="font-mono text-[11px] text-sky-300 hover:text-sky-200 underline underline-offset-2 tabular"
                    >
                      {a.timestamp_label}
                      {a.last_timestamp_label !== a.timestamp_label ? ` → ${a.last_timestamp_label}` : ''} (F-{String(a.frame_number).padStart(3, '0')})
                    </button>
                    {a.occurrence_count > 1 && (
                      <span className="chip font-mono text-[10px] tabular">merged ×{a.occurrence_count}</span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-white">{a.title}</div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{a.reason}</p>
                </div>
                <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">{a.status}</span>
                  {a.status !== 'resolved' ? (
                    <button
                      type="button"
                      onClick={() => handleAlertStatus(a.id, 'resolved')}
                      className="px-3 py-1.5 text-[11px] font-medium rounded-lg border border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.1] transition-colors"
                    >
                      Resolve
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleAlertStatus(a.id, 'open')}
                      className="px-3 py-1.5 text-[11px] rounded-lg border border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Evidence Log */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-semibold text-white tabular">
            Evidence Log <span className="text-zinc-500 font-normal">({visibleFrames.length} of {frames.length} frames)</span>
          </h2>
          <div className="inline-flex p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.07] text-[11px]">
            <button
              type="button"
              onClick={() => setDetectionsOnly(true)}
              className={`px-3 py-1 rounded-md transition-all ${
                detectionsOnly ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Detections Only
            </button>
            <button
              type="button"
              onClick={() => setDetectionsOnly(false)}
              className={`px-3 py-1 rounded-md transition-all ${
                !detectionsOnly ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              All Frames
            </button>
          </div>
        </div>

        <div className="card p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search car, person, TRK-001, 00:04..."
              className="w-full input-field pl-8 py-1.5 text-xs"
            />
          </div>
          <select
            value={objectType}
            onChange={(e) => setObjectType(e.target.value)}
            className="input-field py-1.5 text-xs"
          >
            <option value="all">All Objects</option>
            <option value="person">Person</option>
            <option value="vehicle">Vehicle (all)</option>
            <option value="car">Car</option>
            <option value="truck">Truck</option>
            <option value="bus">Bus</option>
            <option value="bicycle">Bicycle</option>
            <option value="bag">Bag / Backpack</option>
            <option value="animal">Animal</option>
          </select>
          <select
            value={activity}
            onChange={(e) => setActivity(e.target.value)}
            className="input-field py-1.5 text-xs"
          >
            <option value="all">All Activities</option>
            <option value="entered_view">Entered view</option>
            <option value="moving">Moving</option>
            <option value="stationary">Stationary</option>
            <option value="parked">Parked</option>
            <option value="prolonged_presence">Prolonged presence</option>
            <option value="unattended">Unattended</option>
          </select>
          <div className="flex gap-1.5">
            <input
              type="number"
              min="0"
              placeholder="From s"
              value={startSec}
              onChange={(e) => setStartSec(e.target.value)}
              className="w-1/2 input-field py-1.5 text-xs font-mono tabular"
            />
            <input
              type="number"
              min="0"
              placeholder="To s"
              value={endSec}
              onChange={(e) => setEndSec(e.target.value)}
              className="w-1/2 input-field py-1.5 text-xs font-mono tabular"
            />
          </div>
          {hasFilters && (
            <div className="lg:col-span-5 flex justify-end">
              <button
                type="button"
                onClick={clearFilters}
                className="text-[11px] text-sky-300 hover:text-sky-200 underline underline-offset-2"
              >
                Clear all filters
              </button>
            </div>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-white/[0.02] text-zinc-500 border-b border-white/[0.07] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="py-3 px-4 font-medium">Frame</th>
                  <th className="py-3 px-3 font-medium">Time</th>
                  <th className="py-3 px-3 font-medium">Summary & Detections</th>
                  <th className="py-3 px-4 font-medium text-right">Telemetry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {loading ? (
                  <tr>
                    <td colSpan="4" className="py-10 text-center text-zinc-500">Filtering SQLite index...</td>
                  </tr>
                ) : visibleFrames.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-10 text-center text-zinc-500">
                      {detectionsOnly && frames.length > 0
                        ? 'No frames contained detections. Switch to "All Frames" to inspect empty frames.'
                        : 'No frames match the current filter.'}
                    </td>
                  </tr>
                ) : (
                  visibleFrames.map((f) => {
                    const grouped = groupFrameObservations(f.observations)
                    const keyEvents = events.filter(
                      (e) => e.frame_number === f.frame_number && e.event_type !== 'entry' && e.event_type !== 'exit'
                    )
                    const active = selectedFrameNum === f.frame_number
                    return (
                      <tr
                        key={f.id}
                        onClick={() => jumpTo(f.frame_number, f.timestamp_sec)}
                        className={`cursor-pointer align-top transition-colors ${
                          active ? 'bg-sky-500/[0.06]' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-3 px-4 w-28">
                          <div
                            className="w-24 h-14 rounded-md overflow-hidden border border-white/[0.1] bg-black hover:border-white/40 transition-colors"
                            onClick={(e) => {
                              e.stopPropagation()
                              onInspectFrame(f)
                            }}
                          >
                            <img
                              src={api.frameUrl(sessionId, f.frame_number, 'annotated')}
                              alt={`F-${f.frame_number}`}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular whitespace-nowrap">
                          <div className="text-zinc-100 font-medium">{f.timestamp_label}</div>
                          <div className="text-[10px] text-zinc-500 mt-0.5">F-{String(f.frame_number).padStart(3, '0')}</div>
                        </td>
                        <td className="py-3 px-3 space-y-2">
                          <div className="text-zinc-100 font-medium">{f.scene_caption}</div>
                          {grouped.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {grouped.map((g) => (
                                <span
                                  key={g.key}
                                  className={`px-2 py-0.5 text-[11px] font-mono rounded-md border ${
                                    g.inRestricted
                                      ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                                      : 'bg-white/[0.04] text-zinc-300 border-white/[0.08]'
                                  }`}
                                  title={`Tracks: ${g.tracks.join(', ') || '—'} · Max conf: ${Math.round(g.maxConf * 100)}%`}
                                >
                                  {g.label}
                                  {g.count > 1 ? ` ×${g.count}` : ''}
                                  {g.activities.size > 0 ? ` · ${Array.from(g.activities)[0]}` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                          {keyEvents.length > 0 && (
                            <div className="text-[11px] text-orange-300/90">
                              {keyEvents.map((e) => e.title).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-zinc-500 whitespace-nowrap text-right tabular">
                          {f.lat != null && f.lon != null ? (
                            <>
                              <div>{f.lat.toFixed(4)}, {f.lon.toFixed(4)}</div>
                              {f.altitude_m != null && <div>Alt {f.altitude_m.toFixed(1)}m</div>}
                            </>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
