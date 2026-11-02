"""Vercel entry point (Python serverless function): exposes the ASGI app."""
from catlab_site.app import default_app

app = default_app()
