"""Run the same stage-by-stage diagnostics used by the transcription CLI."""

if __package__:
    from .wisp import main
else:
    from wisp import main


if __name__ == "__main__":
    raise SystemExit(main())
