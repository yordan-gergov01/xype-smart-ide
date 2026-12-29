# The closed box in which the factory runs this project's commands (ADR-0058). It is built
# from this text alone. The image needs sh and git, and the tools of the project; the
# project's libraries are installed by install.sh.
#
# Name an image with the project's tools below. Until then no job starts, for example:
#   node:24-bookworm, python:3.12-bookworm, buildpack-deps:bookworm
