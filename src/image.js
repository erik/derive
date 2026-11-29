import EXIF from 'exif-js';

function rationalToNumber(value) {
    if (typeof value === 'number') {
        return value;
    }

    if (!value || typeof value.numerator !== 'number' ||
            typeof value.denominator !== 'number' || value.denominator === 0) {
        return NaN;
    }

    return value.numerator / value.denominator;
}

function degMinSecToDecimal(dms, isNegative) {
    if (!Array.isArray(dms) || dms.length < 3) {
        throw new Error('Invalid GPS coordinate in image metadata.');
    }

    const degrees = rationalToNumber(dms[0]);
    const minutes = rationalToNumber(dms[1]);
    const seconds = rationalToNumber(dms[2]);

    if (![degrees, minutes, seconds].every(Number.isFinite) ||
            degrees < 0 || minutes < 0 || minutes >= 60 ||
            seconds < 0 || seconds >= 60) {
        throw new Error('Invalid GPS coordinate in image metadata.');
    }

    const absDecimal = degrees + minutes / 60 + seconds / 3600;
    return absDecimal * (isNegative ? -1 : 1);
}

function validateCoordinate(value, minimum, maximum, label) {
    if (!Number.isFinite(value) || value < minimum || value > maximum) {
        throw new Error(`Invalid GPS ${label} in image metadata.`);
    }

    return value;
}

export default class Image {
    constructor(imageFile) {
        this.imageFile = imageFile;
    }

    async hasGeolocationData() {
        try {
            const latitude = await this.latitude();
            const longitude = await this.longitude();
            return Number.isFinite(latitude) && Number.isFinite(longitude);
        } catch (error) {
            return false;
        }
    }

    async width() {
        await this.extractExifData();
        return EXIF.getTag(this.imageFile, 'PixelXDimension');
    }

    async height() {
        await this.extractExifData();
        return EXIF.getTag(this.imageFile, 'PixelYDimension');
    }

    async latitude() {
        await this.extractExifData();
        const latitude = EXIF.getTag(this.imageFile, 'GPSLatitude');
        const latRef = EXIF.getTag(this.imageFile, 'GPSLatitudeRef');
        const reference = String(latRef || '').trim().toUpperCase();

        if (!latitude || (reference !== 'N' && reference !== 'S')) {
            throw new Error('No valid GPS latitude data in image metadata.');
        }

        const decimal = degMinSecToDecimal(latitude, reference === 'S');
        return validateCoordinate(decimal, -90, 90, 'latitude');
    }

    async longitude() {
        await this.extractExifData();
        const longitude = EXIF.getTag(this.imageFile, 'GPSLongitude');
        const lngRef = EXIF.getTag(this.imageFile, 'GPSLongitudeRef');
        const reference = String(lngRef || '').trim().toUpperCase();

        if (!longitude || (reference !== 'E' && reference !== 'W')) {
            throw new Error('No valid GPS longitude data in image metadata.');
        }

        const decimal = degMinSecToDecimal(longitude, reference === 'W');
        return validateCoordinate(decimal, -180, 180, 'longitude');
    }

    async extractExifData() {
        await new Promise(resolve => EXIF.getData(this.imageFile, resolve));
    }

    async getImageData() {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Unable to read image file.'));
            reader.readAsDataURL(this.imageFile);
        });
    }
}
