import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Download, Maximize2, Search } from 'lucide-react'
import { api, formatDuration, severityClass } from '../api'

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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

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
      <div className="surface p-10 text-center space-y-3 max-w-xl mx-auto">
        <p className="text-sm text-zinc-400">No video selected yet.</p>
        <button
          type="button"
          onClick={onGoAnalyze}
          className="px-4 py-2 rounded-md text-xs font-medium bg-zinc-100 text-zinc-950"
        >
          Go to Analyze
        </button>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">
        {error}
      </div>
    )
  }

  if (!data) {
    return <div className="p-10 text-center text-sm text-zinc-500">Loading analysis results...</div>
  }

  const { session, summary, object_types, frames, events, alerts, stats } = data
  const visibleFrames = detectionsOnly ? frames.filter((f) => f.observations.length > 0) : frames
  const selectedFrame = frames.find((f) => f.frame_number === selectedFrameNum) || visibleFrames[0] || frames[0] || null

  if (session.status === 'failed') {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-6 space-y-2">
        <div className="text-sm font-medium text-red-300">Analysis failed for “{session.name}”</div>
        <div className="text-xs text-red-200/90">{session.error_message || session.status_message}</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold text-zinc-100">{session.name}</h1>
              <span className="px-2 py-0.5 text-[11px] font-mono rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                {session.perception_mode}
              </span>
              <span className="px-2 py-0.5 text-[11px] font-mono rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                {session.has_telemetry ? `Telemetry: ${session.telemetry_count} pts` : 'Video-only'}
              </span>
            </div>
            <p className="text-sm text-zinc-300 leading-relaxed">{summary || 'No summary generated.'}</p>
          </div>
          <a
            href={api.exportCsvUrl(sessionId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs border border-[#2a3140] bg-[#0b0d11] text-zinc-200 hover:border-zinc-400 shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>

        {/* Restrained monochrome stat strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-[#232936] text-xs">
          <div>
            <div className="text-zinc-500">Duration</div>
            <div className="font-mono text-base text-zinc-100 mt-0.5">{formatDuration(session.duration_sec)}</div>
          </div>
          <div>
            <div className="text-zinc-500">Frames Processed</div>
            <div className="font-mono text-base text-zinc-100 mt-0.5">{stats.total_frames}</div>
          </div>
          <div>
            <div className="text-zinc-500">Detections</div>
            <div className="font-mono text-base text-zinc-100 mt-0.5">{stats.total_detections}</div>
          </div>
          <div>
            <div className="text-zinc-500">Unique Tracks</div>
            <div className="font-mono text-base text-zinc-100 mt-0.5">{stats.unique_tracks}</div>
          </div>
          <div>
            <div className="text-zinc-500">Suspicion Alerts</div>
            <div className={`font-mono text-base mt-0.5 ${stats.suspicion_alerts > 0 ? 'text-orange-400' : 'text-zinc-100'}`}>
              {stats.suspicion_alerts}
            </div>
          </div>
        </div>

        {object_types.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-mono">
            <span className="text-zinc-500 mr-1">Detected classes:</span>
            {object_types.map((ot) => (
              <button
                key={ot.name}
                type="button"
                onClick={() => setObjectType(objectType === ot.name ? 'all' : ot.name)}
                className={`px-2 py-0.5 rounded border ${
                  objectType === ot.name
                    ? 'bg-zinc-200 text-zinc-950 border-zinc-200'
                    : 'bg-[#0b0d11] text-zinc-300 border-[#2a3140] hover:border-zinc-500'
                }`}
              >
                {ot.name}: {ot.count}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Video Player + Evidence Frame Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="surface overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#232936] flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-200">Source Video</span>
            <span className="font-mono text-zinc-500 truncate max-w-[65%]">{session.filename}</span>
          </div>
          <div className="bg-black flex-1 flex items-center justify-center">
            <video
              ref={videoRef}
              src={api.videoUrl(sessionId)}
              controls
              className="w-full max-h-80 object-contain"
            />
          </div>
        </div>

        <div className="surface overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#232936] flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-200">
              {selectedFrame
                ? `Evidence F-${String(selectedFrame.frame_number).padStart(3, '0')} (${selectedFrame.timestamp_label})`
                : 'Evidence Frame'}
            </span>
            {selectedFrame && (
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded border border-[#2a3140] overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVariant('annotated')}
                    className={`px-2 py-0.5 ${variant === 'annotated' ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400'}`}
                  >
                    Annotated
                  </button>
                  <button
                    type="button"
                    onClick={() => setVariant('original')}
                    className={`px-2 py-0.5 ${variant === 'original' ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400'}`}
                  >
                    Original
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectFrame(selectedFrame)}
                  title="Expand frame"
                  className="text-zinc-400 hover:text-zinc-100"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          {selectedFrame ? (
            <>
              <div
                className="bg-black flex items-center justify-center h-64 cursor-pointer"
                onClick={() => onInspectFrame(selectedFrame)}
              >
                <img
                  src={api.frameUrl(sessionId, selectedFrame.frame_number, variant)}
                  alt={`Frame ${selectedFrame.frame_number}`}
                  className="max-h-64 w-auto object-contain"
                />
              </div>
              <div className="px-4 py-2.5 border-t border-[#232936] text-xs space-y-1">
                <div className="text-zinc-200">{selectedFrame.scene_caption}</div>
                <div className="font-mono text-[11px] text-zinc-500">
                  {selectedFrame.lat != null && selectedFrame.lon != null
                    ? `GPS ${selectedFrame.lat.toFixed(5)}, ${selectedFrame.lon.toFixed(5)}${selectedFrame.altitude_m != null ? ` · Alt ${selectedFrame.altitude_m.toFixed(1)}m` : ''}`
                    : 'No telemetry attached to this frame (video-only)'}
                </div>
              </div>
            </>
          ) : (
            <div className="p-10 text-center text-xs text-zinc-500">No frames match current filters.</div>
          )}
        </div>
      </div>

      {/* Security Alerts */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <AlertTriangle className={`w-4 h-4 ${alerts.length > 0 ? 'text-orange-400' : 'text-zinc-500'}`} />
            Security Alerts & Notable Observations ({alerts.length})
          </h2>
          <span className="text-xs text-zinc-500">
            {stats.suspicion_alerts} potential suspicion · {stats.confirmed_notices} confirmed observation
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="surface p-5 text-xs text-zinc-400">
            No suspicious activity detected. All observed objects appeared routine under the configured security rules.
          </div>
        ) : (
          <div className="surface divide-y divide-[#232936]">
            {alerts.map((a) => {
              const isSusp = a.evidence_kind === 'potential_suspicion'
              return (
                <div key={a.id} className="p-4 flex flex-col sm:flex-row gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      const f = frames.find((x) => x.frame_number === a.frame_number)
                      jumpTo(a.frame_number, a.timestamp_sec)
                      if (f) onInspectFrame(f)
                    }}
                    className="w-full sm:w-32 h-20 rounded overflow-hidden border border-[#2a3140] bg-black shrink-0 hover:border-zinc-400"
                    title="Open supporting frame"
                  >
                    <img
                      src={api.frameUrl(sessionId, a.frame_number, 'annotated')}
                      alt={`Alert frame ${a.frame_number}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded ${severityClass(a.severity)}`}>
                        {a.severity}
                      </span>
                      <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                        {isSusp ? 'Potential Suspicion' : 'Confirmed Observation'}
                      </span>
                      <button
                        type="button"
                        onClick={() => jumpTo(a.frame_number, a.timestamp_sec)}
                        className="font-mono text-[11px] text-zinc-300 hover:text-white underline underline-offset-2"
                      >
                        {a.timestamp_label}
                        {a.last_timestamp_label !== a.timestamp_label ? ` → ${a.last_timestamp_label}` : ''} (F-{String(a.frame_number).padStart(3, '0')})
                      </button>
                      {a.occurrence_count > 1 && (
                        <span className="font-mono text-[10px] text-zinc-400">
                          deduped ×{a.occurrence_count}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-zinc-100">{a.title}</div>
                    <p className="text-xs text-zinc-400">{a.reason}</p>
                    <p className="text-xs text-zinc-500">Suggested action: {a.recommendation}</p>
                  </div>
                  <div className="flex sm:flex-col items-end justify-start gap-1.5 shrink-0">
                    <span className="font-mono text-[10px] uppercase text-zinc-500">{a.status}</span>
                    {a.status !== 'resolved' ? (
                      <button
                        type="button"
                        onClick={() => handleAlertStatus(a.id, 'resolved')}
                        className="px-2.5 py-1 text-[11px] rounded border border-[#2a3140] bg-[#0b0d11] text-zinc-300 hover:border-zinc-400"
                      >
                        Resolve
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAlertStatus(a.id, 'open')}
                        className="px-2.5 py-1 text-[11px] rounded border border-[#2a3140] bg-[#0b0d11] text-zinc-400 hover:text-zinc-200"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Search & Chronological Frame / Event Index */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-100">
            Evidence Log ({visibleFrames.length} shown of {frames.length} frames)
          </h2>
          <div className="inline-flex rounded border border-[#2a3140] overflow-hidden text-[11px]">
            <button
              type="button"
              onClick={() => setDetectionsOnly(true)}
              className={`px-2.5 py-1 ${detectionsOnly ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400 hover:text-zinc-200'}`}
            >
              Detections Only
            </button>
            <button
              type="button"
              onClick={() => setDetectionsOnly(false)}
              className={`px-2.5 py-1 ${!detectionsOnly ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400 hover:text-zinc-200'}`}
            >
              All Frames
            </button>
          </div>
        </div>

        <div className="surface p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search truck, person, TRK-001, 00:04..."
              className="w-full input-dark pl-8 py-1.5 text-xs"
            />
          </div>
          <select
            value={objectType}
            onChange={(e) => setObjectType(e.target.value)}
            className="input-dark py-1.5 text-xs"
          >
            <option value="all">All Objects</option>
            <option value="person">Person</option>
            <option value="vehicle">Vehicle (all)</option>
            <option value="car">Car</option>
            <option value="truck">Truck</option>
            <option value="bus">Bus</option>
            <option value="bag">Bag / Backpack</option>
            <option value="animal">Animal</option>
          </select>
          <select
            value={activity}
            onChange={(e) => setActivity(e.target.value)}
            className="input-dark py-1.5 text-xs"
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
              className="w-1/2 input-dark py-1.5 text-xs font-mono"
            />
            <input
              type="number"
              min="0"
              placeholder="To s"
              value={endSec}
              onChange={(e) => setEndSec(e.target.value)}
              className="w-1/2 input-dark py-1.5 text-xs font-mono"
            />
          </div>
        </div>

        <div className="surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#0d1016] text-zinc-500 border-b border-[#232936] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Evidence</th>
                  <th className="py-2.5 px-3 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Detections & Events</th>
                  <th className="py-2.5 px-3 font-medium">Telemetry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232936]">
                {loading ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-zinc-500">Filtering SQLite index...</td>
                  </tr>
                ) : visibleFrames.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-zinc-500">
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
                        className={`cursor-pointer align-top transition-colors ${active ? 'bg-[#171c26]' : 'hover:bg-[#141820]'}`}
                      >
                        <td className="py-2.5 px-3 w-28">
                          <div
                            className="w-24 h-14 rounded overflow-hidden border border-[#2a3140] bg-black"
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
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <div className="text-zinc-100">{f.timestamp_label}</div>
                          <div className="text-[10px] text-zinc-500">F-{String(f.frame_number).padStart(3, '0')}</div>
                        </td>
                        <td className="py-2.5 px-3 space-y-1.5">
                          <div className="text-zinc-100 font-medium">{f.scene_caption}</div>
                          {grouped.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {grouped.map((g) => (
                                <span
                                  key={g.key}
                                  className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                                    g.inRestricted
                                      ? 'bg-red-500/10 text-red-400 border-red-500/30'
                                      : 'bg-[#0b0d11] text-zinc-300 border-[#2a3140]'
                                  }`}
                                  title={`Tracks: ${g.tracks.join(', ') || '—'} · Max conf: ${Math.round(g.maxConf * 100)}%`}
                                >
                                  {g.label}
                                  {g.count > 1 ? ` ×${g.count}` : ''}
                                  {g.activities.size > 0 ? ` · ${Array.from(g.activities).slice(0, 1).join('')}` : ''}
                                  {` (${Math.round(g.maxConf * 100)}%)`}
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
                        <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                          {f.lat != null && f.lon != null ? (
                            <>
                              <div>{f.lat.toFixed(4)}, {f.lon.toFixed(4)}</div>
                              {f.altitude_m != null && <div>Alt {f.altitude_m.toFixed(1)}m</div>}
                            </>
                          ) : (
                            <span>Video-only</span>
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
