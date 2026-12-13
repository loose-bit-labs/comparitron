#!/bin/bash	
	
_bwatch_main() {
	for j in ${*} ; do
		(
		jq .meta.env.server.totalSlots ${j}
		jq -r '.runs[].summary.aggTps' ${j} | head -22
		)  | xargs
	done | column -t
}

_bwatch_main ${*}
