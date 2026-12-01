/* Перетворення записів бази у формат JSON, який уже використовує сайт (той самий, що в data/data.json).
   Завдяки цьому фронтенду не треба переписувати картки, карти й сторінку маршруту. */

import type { Region, Review, Route } from '@prisma/client';

type LatLng = [number, number];

export function toRegionJson(region: Region) {
  return {
    id: region.id,
    name: region.name,
    ...(region.longName && { longName: region.longName }),
    tagline: region.tagline,
    short: region.short,
    peak: region.peak,
    peakShort: region.peakShort,
    difficulty: region.difficultyLabel,
    season: region.season,
    start: region.start,
    image: region.image,
    months: [region.monthFrom, region.monthTo] as LatLng,
    access: region.access,
    center: [region.centerLat, region.centerLng] as LatLng,
    outline: region.outline as LatLng[]
  };
}

export function toRouteJson(route: Route) {
  return {
    id: route.id,
    name: route.name,
    region: route.regionId,
    difficulty: route.difficulty.toLowerCase() as 'easy' | 'medium' | 'hard',
    days: route.days,
    distanceKm: route.distanceKm,
    gainM: route.gainM,
    peakM: route.peakM,
    start: route.start,
    popularity: route.popularity,
    description: route.description,
    highlights: route.highlights,
    image: route.image,
    ...(route.subtitle && { subtitle: route.subtitle }),
    ...(route.hero && { hero: route.hero }),
    // Порожніх списків не віддаємо: сайт тоді бере «Як дістатися» з регіону, а поради — загальні (route.access || region.access)
    ...(route.access.length > 0 && { access: route.access }),
    ...(route.tips.length > 0 && { tips: route.tips }),
    ...(route.gallery && { gallery: route.gallery as { src: string; caption: string }[] }),
    coords: {
      start: [route.startLat, route.startLng] as LatLng,
      peak: [route.peakLat, route.peakLng] as LatLng,
      ...(route.peakName && { peakName: route.peakName }),
      ...(route.endLat !== null && route.endLng !== null && { end: [route.endLat, route.endLng] as LatLng }),
      ...(route.endName && { endName: route.endName })
    },
    /** Орієнтовна вартість з особи (2 людини, колиба, трансфер), грн */
    estimatePerPerson: route.estimatePerPerson
  };
}

export function toReviewJson(review: Review) {
  return {
    id: review.id,
    name: review.authorName,
    route: review.routeId,
    rating: review.rating,
    text: review.text,
    /** Автор писав з акаунта на сайті (а не як гість) */
    fromAccount: review.userId !== null,
    publishedAt: review.publishedAt?.toISOString() ?? null
  };
}
