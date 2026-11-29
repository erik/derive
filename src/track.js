// This file is adapted from taterbase/gpx-parser
//
// https://github.com/taterbase/gpx-parser
//
// See https://www.topografix.com/gpx/1/1 for details on the schema for
// GPX files.

import FitParser from 'fit-file-parser';
import IGCParser from 'igc-parser';
import { parseSkizFile } from 'skiz-parser';

function parseXML(xmlString) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString.trimStart(), 'text/xml');

    const parseError = doc.querySelector('parsererror');
    if (parseError) {
        throw new Error('XML parsing error: ' + parseError.textContent);
    }

    return doc;
}

function getTextContent(element, tagName) {
    const el = element.querySelector(tagName);
    return el ? el.textContent : null;
}

function queryElements(element, tagName) {
    return Array.from(element.querySelectorAll(tagName));
}

// Return null for missing, non-numeric, or out-of-range GPS coordinates.
// Zero is a valid coordinate (the Equator and the Prime Meridian).
function parseCoordinate(value, minimum, maximum) {
    if (value === null || typeof value === 'undefined' || String(value).trim() === '') {
        return null;
    }

    const coordinate = Number(value);
    if (!Number.isFinite(coordinate) || coordinate < minimum || coordinate > maximum) {
        return null;
    }

    return coordinate;
}

function makePoint(latitude, longitude) {
    const lat = parseCoordinate(latitude, -90, 90);
    const lng = parseCoordinate(longitude, -180, 180);

    if (lat === null || lng === null) {
        return null;
    }

    return {lat, lng};
}

function extractGPXTracks(gpx) {
    const tracks = queryElements(gpx, 'trk');
    const routes = queryElements(gpx, 'rte');

    if (tracks.length === 0 && routes.length === 0) {
        console.log('GPX file has neither tracks nor routes!', gpx);
        throw new Error('Unexpected gpx file format.');
    }

    const parsedTracks = [];

    for (const trk of tracks) {
        const name = getTextContent(trk, 'name') || 'untitled';
        const activityType = getTextContent(trk, 'type') || null;
        let timestamp;

        for (const trkseg of queryElements(trk, 'trkseg')) {
            const points = [];

            for (const trkpt of queryElements(trkseg, 'trkpt')) {
                const timeEl = trkpt.querySelector('time');
                if (timeEl && timeEl.textContent) {
                    timestamp = new Date(timeEl.textContent);
                }

                const point = makePoint(
                    trkpt.getAttribute('lat'),
                    trkpt.getAttribute('lon')
                );

                if (point) {
                    points.push(point);
                }
            }

            if (points.length > 0) {
                parsedTracks.push({ timestamp, points, name, activityType });
            }
        }
    }

    for (const rte of routes) {
        const name = getTextContent(rte, 'name') || 'untitled';
        let timestamp;
        const points = [];

        for (const pt of queryElements(rte, 'rtept')) {
            const timeEl = pt.querySelector('time');
            if (timeEl && timeEl.textContent) {
                timestamp = new Date(timeEl.textContent);
            }

            const point = makePoint(
                pt.getAttribute('lat'),
                pt.getAttribute('lon')
            );

            if (point) {
                points.push(point);
            }
        }

        if (points.length > 0) {
            parsedTracks.push({ timestamp, points, name });
        }
    }

    return parsedTracks;
}

function extractTCXTracks(tcx, name) {
    const activities = queryElements(tcx, 'Activity');

    if (activities.length === 0) {
        console.log('TCX file has no activities!', tcx);
        throw new Error('Unexpected tcx file format.');
    }

    const parsedTracks = [];
    const activityType = activities[0].getAttribute('Sport') || null;

    for (const activity of activities) {
        const laps = queryElements(activity, 'Lap');

        for (const lap of laps) {
            const tracks = queryElements(lap, 'Track');
            if (tracks.length === 0) {
                continue;
            }

            for (const track of tracks) {
                const trackPoints = queryElements(track, 'Trackpoint')
                    .filter(tp => tp.querySelector('Position'));

                let timestamp;
                const points = [];

                for (const trkpt of trackPoints) {
                    const timeEl = trkpt.querySelector('Time');
                    if (timeEl && timeEl.textContent) {
                        timestamp = new Date(timeEl.textContent);
                    }

                    const position = trkpt.querySelector('Position');
                    if (position) {
                        const latEl = position.querySelector('LatitudeDegrees');
                        const lngEl = position.querySelector('LongitudeDegrees');

                        if (latEl && lngEl) {
                            const point = makePoint(latEl.textContent, lngEl.textContent);
                            if (point) {
                                points.push(point);
                            }
                        }
                    }
                }

                if (points.length > 0) {
                    parsedTracks.push({ timestamp, points, name, activityType });
                }
            }
        }
    }

    return parsedTracks;
}

function extractFITTracks(fit, name) {
    if (!fit.records || fit.records.length === 0) {
        console.log('FIT file has no records!', fit);
        throw new Error('Unexpected FIT file format.');
    }

    let timestamp;
    const points = [];
    const activityType = fit.sport && fit.sport.sport
        ? String(fit.sport.sport).toLowerCase()
        : null;

    for (const record of fit.records) {
        const point = makePoint(record.position_lat, record.position_long);
        if (point) {
            points.push(point);
        }

        record.timestamp && (timestamp = record.timestamp);
    }

    return points.length > 0 ? [{ timestamp, points, name, activityType }] : [];
}

function extractIGCTracks(igc) {
    const points = [];
    let timestamp = null;

    for (const fix of igc.fixes) {
        const point = makePoint(fix.latitude, fix.longitude);
        if (point) {
            points.push(point);
        }

        timestamp = timestamp || new Date(fix.timestamp);
    }

    const name = 'igc';
    return points.length > 0 ? [{ timestamp, points, name }] : [];
}

function extractSKIZTracks(skiz) {
    const points = [];
    let timestamp = null;

    for (const node of skiz.trackNodes) {
        const point = makePoint(node.latitude, node.longitude);
        if (point) {
            points.push(point);
        }

        node.timestamp && (timestamp = node.timestamp);
    }

    const name = 'skiz';
    return points.length > 0 ? [{ timestamp, points, name }] : [];
}

function decompressFile(file) {
    if (typeof window.DecompressionStream !== 'function') {
        throw new Error('This browser does not support gzip decompression.');
    }

    const stream = file
        .stream()
        .pipeThrough(new window.DecompressionStream('gzip'));
    return new Response(stream);
}

async function readFile(file, encoding, isGzipped) {
    const stream = isGzipped ? decompressFile(file) : file;
    const buffer = await stream.arrayBuffer();

    return encoding === 'text'
        ? new TextDecoder().decode(buffer)
        : buffer;
}

export default function extractTracks(file) {
    const isGzipped = /\.gz$/i.test(file.name);
    const strippedName = file.name.replace(/\.gz$/i, '');
    const format = strippedName.split('.').pop().toLowerCase();

    switch (format) {
    /* Handle XML based file formats the same way */
    case 'gpx':
    case 'tcx':
        return readFile(file, 'text', isGzipped)
            .then(textContents => new Promise((resolve, reject) => {
                try {
                    const doc = parseXML(textContents);

                    if (doc.querySelector('gpx')) {
                        resolve(extractGPXTracks(doc));
                    } else if (doc.querySelector('TrainingCenterDatabase')) {
                        resolve(extractTCXTracks(doc, strippedName));
                    } else {
                        reject(new Error('Invalid file type.'));
                    }
                } catch (error) {
                    reject(error);
                }
            }));

    case 'fit':
        return readFile(file, 'binary', isGzipped)
            .then(contents => new Promise((resolve, reject) => {
                const parser = new FitParser({
                    force: true,
                    mode: 'list',
                });

                parser.parse(contents, (err, result) => {
                    if (err) {
                        reject(err);
                    } else {
                        try {
                            resolve(extractFITTracks(result, strippedName));
                        } catch (error) {
                            reject(error);
                        }
                    }
                });
            }));

    case 'igc':
        return readFile(file, 'text', isGzipped)
            .then(textContents => new Promise((resolve, reject) => {
                try {
                    resolve(extractIGCTracks(IGCParser.parse(textContents, {lenient: true})));
                } catch (error) {
                    reject(error);
                }
            }));

    case 'skiz':
        return readFile(file, 'binary', isGzipped)
            .then(contents => new Promise((resolve, reject) => {
                parseSkizFile(contents, (err, result) => {
                    if (err) {
                        reject(err);
                    } else {
                        try {
                            resolve(extractSKIZTracks(result));
                        } catch (error) {
                            reject(error);
                        }
                    }
                });
            }));

    default:
        throw new Error(`Unsupported file format: ${format}`);
    }
}
