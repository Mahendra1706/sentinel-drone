import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Maximize2, Search } from 'lucide-react'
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
      <div className="panel p-12 text-center space-y-3 max-w-md mx-auto">
        <p className="text-[13px] text-[#a6acb6]">No processed video selected.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-3.5 py-1.5 rounded bg-[#f1f2f4] text-[#0c0d0f] text-[12px] font-medium"
        >
          Open Analyze
        </button>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded border border-[#5c1e24] bg-[#2a1215] p-4 text-[13px] text-[#f87171]">
        {error}
      </div>
    )
  }

  if (!data) {
    return <div className="p-16 text-center text-[12px] font-mono text-[#757c87]">Loading session...</div>
  }

  const { session, summary, object_types, frames, events, alerts, stats } = data
  const visibleFrames = detectionsOnly ? frames.filter((f) => f.observations.length > 0) : frames
  const selectedFrame = frames.find((f) => f.frame_number === selectedFrameNum) || visibleFrames[0] || frames[0] || null
  const alertFrameSet = new Set(alerts.map((a) => a.frame_number))

  if (session.status === 'failed') {
    return (
      <div className="rounded border border-[#5c1e24] bg-[#2a1215] p-5 space-y-1">
        <div className="text-[13px] font-medium text-[#f87171]">Processing failed: {session.name}</div>
        <div className="text-[12px] text-[#fca5a5]/90">{session.error_message || session.status_message}</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header & Metrics Bar */}
      <div className="panel">
        <div className="p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4 border-b border-[#22252a]">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[18px] font-semibold tracking-tight text-[#f1f2f4]">{session.name}</h1>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#1a1d21] border border-[#2c3037] text-[#a6acb6]">
                {session.filename}
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#1a1d21] border border-[#2c3037] text-[#a6acb6]">
                {session.has_telemetry
                  ? `telemetry ${stats.telemetry_matched_frames ?? 0}/${stats.total_frames}`
                  : 'video-only'}
              </span>
            </div>
            <p className="text-[13px] text-[#a6acb6] leading-relaxed">{summary || 'Processing summary unavailable.'}</p>
          </div>
          <a
            href={api.exportCsvUrl(sessionId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#2a2e35] bg-[#16191e] hover:bg-[#1e2228] text-[12px] text-[#e6e7ea] transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#22252a]">
          {[
            ['DURATION', formatDuration(session.duration_sec), 'text-[#f1f2f4]'],
            ['FRAMES', stats.total_frames, 'text-[#f1f2f4]'],
            ['DETECTIONS', stats.total_detections, 'text-[#f1f2f4]'],
            ['TRACKS', stats.unique_tracks, 'text-[#f1f2f4]'],
            ['ALERTS', stats.suspicion_alerts, stats.suspicion_alerts > 0 ? 'text-[#fb923c]' : 'text-[#848a94]'],
          ].map(([k, v, cls]) => (
            <div key={k} className="px-4 py-3">
              <div className="meta-label">{k}</div>
              <div className={`font-mono text-[18px] font-medium tabular mt-0.5 ${cls}`}>{v}</div>
            </div>
          ))}
        </div>

        {object_types.length > 0 && (
          <div className="px-4 py-2.5 border-t border-[#22252a] bg-[#0e1013] flex flex-wrap items-center gap-1.5">
            <span className="meta-label mr-1.5">Classes:</span>
            {object_types.map((ot) => {
              const active = objectType === ot.name
              return (
                <button
                  key={ot.name}
                  type="button"
                  onClick={() => setObjectType(active ? 'all' : ot.name)}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors ${
                    active
                      ? 'bg-[#f1f2f4] text-[#0c0d0f] border-[#f1f2f4] font-medium'
                      : 'bg-[#14171c] text-[#b4b9c2] border-[#282c34] hover:border-[#4b525e]'
                  }`}
                >
                  {ot.name} ({ot.count})
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Video Player + Evidence Frame Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#22252a] flex items-center justify-between">
            <span className="meta-label">Source Playback</span>
            <span className="font-mono text-[11px] text-[#757c87] tabular">
              {session.width}×{session.height} · {session.fps} fps
            </span>
          </div>
          <div className="bg-black flex-1 flex items-center justify-center min-h-[240px]">
            {videoPlaybackError ? (
              <div className="p-6 text-center text-[12px] text-[#848a94] max-w-sm space-y-1">
                <div className="text-[#e6e7ea] font-medium">Codec unsupported by browser player</div>
                <div>OpenCV decoded all frames successfully. Use the Evidence Frame viewer to inspect them.</div>
              </div>
            ) : (
              <video
                ref={videoRef}
                src={api.videoUrl(sessionId)}
                controls
                onError={() => setVideoPlaybackError(true)}
                className="w-full max-h-[340px] object-contain"
              />
            )}
          </div>
          {frames.length > 1 && session.duration_sec > 0 && (
            <div className="px-4 py-2.5 border-t border-[#22252a] bg-[#0e1013] space-y-1.5">
              <div className="flex justify-between meta-label">
                <span>Activity markers</span>
                <span className="tabular">{formatDuration(session.duration_sec)}</span>
              </div>
              <div className="relative h-2.5 w-full bg-[#1a1d21] rounded-sm overflow-hidden">
                {frames.map((f) => {
                  const pct = Math.min(99, Math.max(0, (f.timestamp_sec / session.duration_sec) * 100))
                  const hasAlert = alertFrameSet.has(f.frame_number)
                  if (!f.observations.length && !hasAlert) return null
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => jumpTo(f.frame_number, f.timestamp_sec)}
                      title={`${f.timestamp_label} — ${f.scene_caption}`}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 bottom-0 w-1.5 -translate-x-1/2 ${
                        hasAlert ? 'bg-[#ea580c]' : 'bg-[#7d8594]'
                      }`}
                    />
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className="panel overflow-hidden flex flex-col">
          <div className="px-4 py-2 border-b border-[#22252a] flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#d0d3d9] tabular">
              {selectedFrame
                ? `FRAME ${String(selectedFrame.frame_number).padStart(3, '0')} · ${selectedFrame.timestamp_label}`
                : 'FRAME INSPECTOR'}
            </span>
            {selectedFrame && (
              <div className="flex items-center gap-2">
                <div className="inline-flex border border-[#2a2e35] rounded overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVariant('annotated')}
                    className={`px-2 py-0.5 transition-colors ${
                      variant === 'annotated' ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'
                    }`}
                  >
                    Annotated
                  </button>
                  <button
                    type="button"
                    onClick={() => setVariant('original')}
                    className={`px-2 py-0.5 transition-colors ${
                      variant === 'original' ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'
                    }`}
                  >
                    Original
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectFrame({ ...selectedFrame, telemetry_explicit_absent: !session.has_telemetry })}
                  title="Open full size"
                  className="p-1 text-[#848a94] hover:text-[#f1f2f4]"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          {selectedFrame ? (
            <>
              <div
                className="bg-black flex items-center justify-center flex-1 min-h-[240px] max-h-[340px] cursor-zoom-in"
                onClick={() => onInspectFrame({ ...selectedFrame, telemetry_explicit_absent: !session.has_telemetry })}
              >
                <img
                  src={api.frameUrl(sessionId, selectedFrame.frame_number, variant)}
                  alt={`Frame ${selectedFrame.frame_number}`}
                  className="max-h-[340px] w-auto object-contain"
                />
              </div>
              <div className="px-4 py-2.5 border-t border-[#22252a] bg-[#0e1013] flex flex-wrap justify-between gap-2 text-[12px]">
                <span className="text-[#e6e7ea]">{selectedFrame.scene_caption}</span>
                <span className="font-mono text-[11px] text-[#757c87] tabular">
                  {selectedFrame.lat != null && selectedFrame.lon != null
                    ? `${selectedFrame.lat.toFixed(5)}, ${selectedFrame.lon.toFixed(5)}${selectedFrame.altitude_m != null ? ` · ${selectedFrame.altitude_m.toFixed(1)}m` : ''}`
                    : 'no telemetry'}
                </span>
              </div>
            </>
          ) : (
            <div className="p-12 text-center text-[12px] text-[#6d7480]">No frames match active filters.</div>
          )}
        </div>
      </div>

      {/* Security Alerts */}
      <div className="panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[#22252a] flex items-center justify-between">
          <span className="meta-label">Security Alerts</span>
          <span className="font-mono text-[11px] text-[#757c87] tabular">
            {alerts.length === 0 ? '0 flagged' : `${alerts.length} flagged`}
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="px-4 py-5 text-[13px] text-[#848a94]">
            No suspicious activity flagged under the active deterministic rules.
          </div>
        ) : (
          <div className="divide-y divide-[#1e2126]">
            {alerts.map((a) => (
              <div key={a.id} className={`border-l-2 ${severityAccentBar(a.severity)} p-4 flex flex-col sm:flex-row gap-4`}>
                <button
                  type="button"
                  onClick={() => {
                    const f = frames.find((x) => x.frame_number === a.frame_number)
                    jumpTo(a.frame_number, a.timestamp_sec)
                    if (f) onInspectFrame({ ...f, telemetry_explicit_absent: !session.has_telemetry })
                  }}
                  className="w-full sm:w-28 h-16 rounded overflow-hidden border border-[#2a2e35] bg-black shrink-0 hover:border-[#636a75]"
                >
                  <img
                    src={api.frameUrl(sessionId, a.frame_number, 'annotated')}
                    alt={`Alert frame ${a.frame_number}`}
                    className="w-full h-full object-cover"
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded ${severityBadge(a.severity)}`}>
                      {a.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() => jumpTo(a.frame_number, a.timestamp_sec)}
                      className="font-mono text-[11px] text-[#d0d3d9] hover:text-white underline underline-offset-2 tabular"
                    >
                      {a.timestamp_label}
                      {a.last_timestamp_label !== a.timestamp_label ? `–${a.last_timestamp_label}` : ''} (F-{String(a.frame_number).padStart(3, '0')})
                    </button>
                    {a.occurrence_count > 1 && (
                      <span className="font-mono text-[10px] text-[#757c87]">merged ×{a.occurrence_count}</span>
                    )}
                  </div>
                  <div className="text-[13px] font-medium text-[#f1f2f4]">{a.title}</div>
                  <p className="text-[12px] text-[#959ba6]">{a.reason}</p>
                </div>
                <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0">
                  <span className="font-mono text-[10px] uppercase text-[#6d7480]">{a.status}</span>
                  <button
                    type="button"
                    onClick={() => handleAlertStatus(a.id, a.status === 'resolved' ? 'open' : 'resolved')}
                    className="px-2.5 py-1 text-[11px] rounded border border-[#2a2e35] bg-[#16191e] hover:bg-[#1e2228] text-[#d0d3d9]"
                  >
                    {a.status === 'resolved' ? 'Reopen' : 'Resolve'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Evidence Log */}
      <div className="panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[#22252a] flex flex-wrap items-center justify-between gap-2">
          <span className="meta-label tabular">
            Evidence Log · {visibleFrames.length}/{frames.length} Frames
          </span>
          <div className="inline-flex border border-[#2a2e35] rounded overflow-hidden text-[11px]">
            <button
              type="button"
              onClick={() => setDetectionsOnly(true)}
              className={`px-2.5 py-0.5 ${detectionsOnly ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'}`}
            >
              Detections Only
            </button>
            <button
              type="button"
              onClick={() => setDetectionsOnly(false)}
              className={`px-2.5 py-0.5 ${!detectionsOnly ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'}`}
            >
              All Frames
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-[#22252a] bg-[#0e1013] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-[#616772] absolute left-2.5 top-2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search object, track, timestamp..."
              className="w-full field pl-8 text-[12px]"
            />
          </div>
          <select value={objectType} onChange={(e) => setObjectType(e.target.value)} className="field text-[12px]">
            <option value="all">All Objects</option>
            <option value="person">Person</option>
            <option value="vehicle">Vehicle (all)</option>
            <option value="car">Car</option>
            <option value="truck">Truck</option>
            <option value="bus">Bus</option>
            <option value="bicycle">Bicycle</option>
            <option value="bag">Bag</option>
            <option value="animal">Animal</option>
          </select>
          <select value={activity} onChange={(e) => setActivity(e.target.value)} className="field text-[12px]">
            <option value="all">All Activities</option>
            <option value="entered_view">Entered view</option>
            <option value="moving">Moving</option>
            <option value="stationary">Stationary</option>
            <option value="parked">Parked</option>
            <option value="prolonged_presence">Prolonged presence</option>
            <option value="unattended">Unattended</option>
          </select>
          <input type="number" min="0" placeholder="From (s)" value={startSec} onChange={(e) => setStartSec(e.target.value)} className="field text-[12px] font-mono tabular" />
          <div className="flex gap-2">
            <input type="number" min="0" placeholder="To (s)" value={endSec} onChange={(e) => setEndSec(e.target.value)} className="w-full field text-[12px] font-mono tabular" />
            {hasFilters && (
              <button type="button" onClick={clearFilters} className="text-[11px] text-[#a6acb6] hover:text-white shrink-0">
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px] border-collapse">
            <thead className="bg-[#0e1013] border-b border-[#22252a]">
              <tr className="meta-label">
                <th className="py-2 px-4 font-normal">Thumb</th>
                <th className="py-2 px-3 font-normal">Time</th>
                <th className="py-2 px-3 font-normal">Observation</th>
                <th className="py-2 px-4 font-normal text-right">Telemetry</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e2126]">
              {loading ? (
                <tr><td colSpan="4" className="py-8 text-center text-[#757c87] font-mono text-[11px]">Querying SQLite...</td></tr>
              ) : visibleFrames.length === 0 ? (
                <tr>
                  <td colSpan="4" className="py-8 text-center text-[#757c87]">
                    {detectionsOnly && frames.length > 0 ? 'No detections found. Switch to All Frames.' : 'No frames match active filters.'}
                  </td>
                </tr>
              ) : (
                visibleFrames.map((f) => {
                  const grouped = groupFrameObservations(f.observations)
                  const keyEvents = events.filter((e) => e.frame_number === f.frame_number && e.event_type !== 'entry' && e.event_type !== 'exit')
                  const active = selectedFrameNum === f.frame_number
                  return (
                    <tr
                      key={f.id}
                      onClick={() => jumpTo(f.frame_number, f.timestamp_sec)}
                      className={`cursor-pointer align-top transition-colors ${active ? 'bg-[#191d23]' : 'hover:bg-[#16191e]'}`}
                    >
                      <td className="py-2.5 px-4 w-28">
                        <div
                          className="w-24 h-14 rounded-sm overflow-hidden border border-[#2a2e35] bg-black"
                          onClick={(e) => {
                            e.stopPropagation()
                            onInspectFrame({ ...f, telemetry_explicit_absent: !session.has_telemetry })
                          }}
                        >
                          <img src={api.frameUrl(sessionId, f.frame_number, 'annotated')} alt={`F-${f.frame_number}`} className="w-full h-full object-cover" />
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular whitespace-nowrap">
                        <div className="text-[#f1f2f4]">{f.timestamp_label}</div>
                        <div className="text-[10px] text-[#6d7480]">F-{String(f.frame_number).padStart(3, '0')}</div>
                      </td>
                      <td className="py-2.5 px-3 space-y-1.5">
                        <div className="text-[#e6e7ea]">{f.scene_caption}</div>
                        {grouped.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {grouped.map((g) => (
                              <span
                                key={g.key}
                                className={`px-1.5 py-0.5 font-mono text-[10px] rounded border ${
                                  g.inRestricted
                                    ? 'bg-[#2a1215] text-[#f87171] border-[#5c1e24]'
                                    : 'bg-[#1a1d21] text-[#b4b9c2] border-[#2c3037]'
                                }`}
                              >
                                {g.label}{g.count > 1 ? ` ×${g.count}` : ''}{g.activities.size > 0 ? ` · ${Array.from(g.activities)[0]}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                        {keyEvents.length > 0 && (
                          <div className="text-[11px] text-[#fb923c]">{keyEvents.map((e) => e.title).join(' · ')}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#757c87] text-right whitespace-nowrap tabular">
                        {f.lat != null && f.lon != null ? (
                          <>
                            <div>{f.lat.toFixed(4)}, {f.lon.toFixed(4)}</div>
                            {f.altitude_m != null && <div>{f.altitude_m.toFixed(1)}m</div>}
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
  )
}
