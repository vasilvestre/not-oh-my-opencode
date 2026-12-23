# One image per scenario: the bench image, a local GitHub and a clone in /app.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG SCENARIO
COPY gh /usr/local/bin/gh
COPY scenario.py /tmp/scenario.py
# The base image keeps workflow packs in /app/.awf. Both arms would see them in
# their working directory, and /app is a clone of the project here.
RUN rm -rf /app && mkdir -p /app \
 && python3 /tmp/scenario.py build "$SCENARIO" \
 && rm /tmp/scenario.py \
 && test -z "$(git -C /app status --porcelain)"
WORKDIR /app
