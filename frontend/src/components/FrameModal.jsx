import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { api } from '../api'

export default function FrameModal({ sessionId, frame, onClose }) {
  const [variant, setVariant] = useState('annotated')

  useEffect(() => {
    setVariant('annotated')
  }, [frame?.frame_number])

  if (!frame || !sessionId) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="surface w-full max-w-4xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#232936] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm">
            <span className="font-mono text-zinc-100">
              Frame F-{String(frame.frame_number).padStart(3, '0')}
            </span>
            <span className="font-mono text-zinc-400">
              {frame.timestamp_label}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded border border-[#2a3140] overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setVariant('annotated')}
                className={`px-2.5 py-1 ${variant === 'annotated' ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400 hover:text-zinc-200'}`}
              >
                Annotated
              </button>
              <button
                type="button"
                onClick={() => setVariant('original')}
                className={`px-2.5 py-1 ${variant === 'original' ? 'bg-zinc-200 text-zinc-950 font-medium' : 'bg-[#0b0d11] text-zinc-400 hover:text-zinc-200'}`}
              >
                Original Frame
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-zinc-400 hover:text-zinc-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="bg-black flex items-center justify-center max-h-[70vh] overflow-hidden">
          <img
            src={api.frameUrl(sessionId, frame.frame_number, variant)}
            alt={`Evidence frame ${frame.frame_number}`}
            className="max-h-[70vh] w-auto object-contain"
          />
        </div>
        {frame.scene_caption && (
          <div className="px-4 py-2.5 border-t border-[#232936] text-xs text-zinc-300 flex flex-wrap justify-between gap-2">
            <span>{frame.scene_caption}</span>
            {frame.lat != null && frame.lon != null ? (
              <span className="font-mono text-zinc-400">
                GPS {frame.lat.toFixed(5)}, {frame.lon.toFixed(5)}
                {frame.altitude_m != null ? ` · Alt ${frame.altitude_m.toFixed(1)}m` : ''}
              </span>
            ) : (
              <span className="font-mono text-zinc-500">Video-only (no telemetry)</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
