import React, { useEffect } from "react";
import { X, Mail, Phone, ExternalLink } from "lucide-react";
import soundNestLogo from "../assets/soundnest-logo.svg";

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

const PROJECTS = [
  { name: "JunoVerse AI", desc: "Portfolio, tools & automation", url: "https://junoverseai.com" },
  { name: "PeeAI", desc: "Learning platform", url: "https://www.peeai.com" },
  { name: "MicTab", desc: "All-in-one production suite", url: "https://www.mictab.com" },
];

const SOCIALS = [
  { label: "GitHub", url: "https://github.com/sayedjohon" },
  { label: "YouTube", url: "https://www.youtube.com/@JunoVerseAI" },
  { label: "X / Twitter", url: "https://x.com/sayedaljohon" },
  { label: "LinkedIn", url: "https://www.linkedin.com/in/sayedjohon/" },
  { label: "Facebook", url: "https://www.facebook.com/Sjohon/" },
  { label: "Instagram", url: "https://www.instagram.com/sayed.johon/" },
  { label: "Telegram", url: "https://t.me/sayedjohon" },
];

export const AboutModal: React.FC<AboutModalProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ds-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soundnest-about-title"
      onClick={onClose}
    >
      <div
        className="ds-modal"
        style={{ maxWidth: 460, width: "92vw", padding: 20 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <img
              src={soundNestLogo}
              alt="SoundNest"
              style={{ width: 40, height: 40, borderRadius: 10 }}
              draggable={false}
            />
            <div>
              <h2
                id="soundnest-about-title"
                style={{ margin: 0, fontSize: 17, fontWeight: 600 }}
              >
                SoundNest
              </h2>
              <div style={{ fontSize: 12, opacity: 0.7 }}>
                By Sayed Johon · JunoVerse AI
              </div>
            </div>
          </div>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-icon"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
          <a
            href="mailto:contact.sayedjohon@gmail.com"
            className="ds-btn ds-btn-secondary"
            style={{ justifyContent: "flex-start", gap: 8, textDecoration: "none" }}
          >
            <Mail size={14} />
            <span>contact.sayedjohon@gmail.com</span>
          </a>
          <a
            href="tel:+8801972072408"
            className="ds-btn ds-btn-secondary"
            style={{ justifyContent: "flex-start", gap: 8, textDecoration: "none" }}
          >
            <Phone size={14} />
            <span>+880 1972-072408</span>
          </a>
        </div>

        <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.6, marginBottom: 8, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Projects
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16 }}>
          {PROJECTS.map((p) => (
            <a
              key={p.url}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className="ds-btn ds-btn-ghost"
              style={{
                justifyContent: "space-between",
                padding: "8px 10px",
                textDecoration: "none",
                border: "1px solid var(--ds-border-subtle, rgba(255,255,255,0.08))",
              }}
            >
              <span style={{ textAlign: "left" }}>
                <strong style={{ display: "block", fontSize: 13 }}>{p.name}</strong>
                <span style={{ fontSize: 11, opacity: 0.65 }}>{p.desc}</span>
              </span>
              <ExternalLink size={13} style={{ opacity: 0.6 }} />
            </a>
          ))}
        </div>

        <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.6, marginBottom: 8, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Connect
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
          {SOCIALS.map((s) => (
            <a
              key={s.url}
              href={s.url}
              target="_blank"
              rel="noreferrer"
              className="ds-btn ds-btn-secondary"
              style={{ fontSize: 12, padding: "4px 10px", textDecoration: "none" }}
            >
              {s.label}
            </a>
          ))}
        </div>

        <div style={{ fontSize: 11, opacity: 0.5, lineHeight: 1.45 }}>
          MIT License · Copyright © 2026 Sayed Johon (JunoVerse AI). Built on open source
          components listed in THIRD_PARTY_NOTICES.md.
        </div>
      </div>
    </div>
  );
};
