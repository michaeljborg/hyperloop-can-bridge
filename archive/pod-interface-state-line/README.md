# Pod interface: state-line design

The pod interface before the master control panel replaced it: a row of state buttons with a pod marker, speed, trip, the last confirmation and raw sensor readings. It talks to the server over the WebSocket (`Success`/`Fail` replies and `{ temperatures, pressures }` readings), with fake data on `?demo`.

Kept for reference; not served. The styles need `public/css/main.css` for the shared tokens.
