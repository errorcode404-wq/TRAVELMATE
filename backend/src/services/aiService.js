const { GoogleGenerativeAI } = require('@google/generative-ai');
const { z } = require('zod');
const config = require('../config');

// Zod Schema for Structured Itinerary Validation
const activitySchema = z.object({
  name: z.string(),
  description: z.string().optional().default(''),
  timeOfDay: z.enum(['morning', 'afternoon', 'evening', 'night']),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  estimatedCost: z.number().nonnegative().optional().default(0),
  currency: z.string().default('USD'),
  category: z.string().optional().default('activity'),
  location: z.string().optional(),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  notes: z.string().optional(),
});

const dayItinerarySchema = z.object({
  dayNumber: z.number().int().positive(),
  date: z.string().optional(),
  location: z.string(),
  summary: z.string(),
  weatherNote: z.string().optional(),
  morning: z.array(activitySchema).default([]),
  afternoon: z.array(activitySchema).default([]),
  evening: z.array(activitySchema).default([]),
});

const generatedItinerarySchema = z.object({
  tripOverview: z.string(),
  destinations: z.array(z.string()),
  days: z.array(dayItinerarySchema),
  estimatedExpenses: z.object({
    transportation: z.number().default(0),
    accommodation: z.number().default(0),
    food: z.number().default(0),
    activities: z.number().default(0),
    miscellaneous: z.number().default(0),
    totalEstimated: z.number().default(0),
    currency: z.string().default('USD'),
  }),
  accommodationSuggestions: z.array(z.object({
    name: z.string(),
    type: z.string(),
    area: z.string(),
    priceRange: z.string(),
    description: z.string().optional(),
  })).default([]),
  transportationSuggestions: z.array(z.object({
    mode: z.string(),
    from: z.string(),
    to: z.string(),
    estimatedCost: z.string().optional(),
    tips: z.string().optional(),
  })).default([]),
  travelTips: z.array(z.string()).default([]),
  safetyConsiderations: z.array(z.string()).default([]),
  packingRecommendations: z.array(z.string()).default([]),
});

const ITINERARY_CACHE_TTL_MS = 15 * 60 * 1000;
const ITINERARY_CACHE_MAX_SIZE = 50;
const itineraryCache = new Map();

function buildItineraryCacheKey(preferences) {
  const destinations = Array.isArray(preferences.destinations)
    ? preferences.destinations.map((d) => String(d).trim().toLowerCase())
    : String(preferences.destinations || '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

  return JSON.stringify({
    startLocation: String(preferences.startLocation || '').trim().toLowerCase(),
    destinations,
    days: parseInt(preferences.days, 10) || 3,
    startDate: preferences.startDate || '',
    endDate: preferences.endDate || '',
    numTravelers: parseInt(preferences.numTravelers, 10) || 1,
    budget: preferences.budget || '',
    currency: String(preferences.currency || 'USD').toUpperCase(),
    travelStyle: String(preferences.travelStyle || 'balanced').toLowerCase(),
    transportationPreference: String(preferences.transportationPreference || '').toLowerCase(),
    accommodationPreference: String(preferences.accommodationPreference || '').toLowerCase(),
    interests: String(preferences.interests || '').trim().toLowerCase(),
    specialRequirements: String(preferences.specialRequirements || '').trim().toLowerCase(),
  });
}

function getCachedItinerary(key) {
  const entry = itineraryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    itineraryCache.delete(key);
    return null;
  }
  return entry.plan;
}

function setCachedItinerary(key, plan) {
  if (itineraryCache.size >= ITINERARY_CACHE_MAX_SIZE) {
    const oldestKey = itineraryCache.keys().next().value;
    if (oldestKey) itineraryCache.delete(oldestKey);
  }
  itineraryCache.set(key, { plan, expiresAt: Date.now() + ITINERARY_CACHE_TTL_MS });
}

/**
 * Generates an itinerary using Google Gemini models (token-optimized with caching & compact schema)
 */
async function generateItineraryPlan(preferences, signal = null) {
  const apiKey = config.geminiApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('MISSING_API_KEY: Google Gemini API key is not configured on the backend. Please add GEMINI_API_KEY to your environment variables.');
  }

  if (signal?.aborted) {
    const abortErr = new Error('Itinerary generation stopped by user');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const cacheKey = buildItineraryCacheKey(preferences);
  const cachedPlan = getCachedItinerary(cacheKey);
  if (cachedPlan) {
    return cachedPlan;
  }

  const daysCount = Math.max(1, Math.min(14, parseInt(preferences.days, 10) || 3));
  const currency = preferences.currency || 'USD';
  const destinationsText = Array.isArray(preferences.destinations)
    ? preferences.destinations.join(', ')
    : preferences.destinations;
  const maxOutputTokens = Math.min(6000, Math.max(1800, daysCount * 450 + 700));

  const genAI = new GoogleGenerativeAI(apiKey);
  const activeModelName = config.geminiModel || 'gemini-3.6-flash';
  const model = genAI.getGenerativeModel({
    model: activeModelName,
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.35,
      maxOutputTokens,
    },
  });

  const prompt = [
    `Create a ${daysCount}-day JSON travel itinerary.`,
    `From:${preferences.startLocation}|To:${destinationsText}|Travelers:${preferences.numTravelers || 1}|Budget:${preferences.budget ? `${preferences.budget} ${currency}` : 'Moderate'}|Currency:${currency}|Style:${preferences.travelStyle || 'Balanced'}|Dates:${preferences.startDate || 'Flex'}-${preferences.endDate || 'Flex'}|Transport:${preferences.transportationPreference || 'Mixed'}|Stay:${preferences.accommodationPreference || 'Hotel'}|Interests:${preferences.interests || 'Top sights,food'}|Notes:${preferences.specialRequirements || 'None'}.`,
    `Rules:1 concise activity per slot(morning/afternoon/evening),<=15 words/description,brief weatherNote & notes,max 2 items per suggestions/tips/safety/packing arrays,numeric estimatedExpenses summing to totalEstimated in ${currency}.`,
    `Schema:{"tripOverview":str,"destinations":[str],"days":[{"dayNumber":int,"date":str,"location":str,"summary":str,"weatherNote":str,"morning":[ACT],"afternoon":[ACT],"evening":[ACT]}],"estimatedExpenses":{"transportation":num,"accommodation":num,"food":num,"activities":num,"miscellaneous":num,"totalEstimated":num,"currency":"${currency}"},"accommodationSuggestions":[{"name":str,"type":str,"area":str,"priceRange":str,"description":str}],"transportationSuggestions":[{"mode":str,"from":str,"to":str,"estimatedCost":str,"tips":str}],"travelTips":[str],"safetyConsiderations":[str],"packingRecommendations":[str]}`,
    `ACT={"name":str,"description":str,"timeOfDay":"morning|afternoon|evening|night","startTime":"HH:MM","endTime":"HH:MM","estimatedCost":num,"currency":"${currency}","category":str,"location":str,"latitude":num,"longitude":num,"notes":str}`,
  ].join('\n');

  try {
    const requestOptions = signal ? { signal } : undefined;
    const result = await model.generateContent(prompt, requestOptions);

    if (signal?.aborted) {
      const abortErr = new Error('Itinerary generation stopped by user');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const text = result.response.text();
    const parsed = JSON.parse(text);

    // Validate with Zod
    const validated = generatedItinerarySchema.parse(parsed);
    setCachedItinerary(cacheKey, validated);
    return validated;
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') {
      const abortErr = new Error('Itinerary generation stopped by user');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (error instanceof z.ZodError) {
      console.error('[AI Validation Error]', error.errors);
      throw new Error(`AI generated response did not pass schema validation: ${error.errors.map(e => e.message).join(', ')}`);
    }
    throw error;
  }
}

/**
 * AI travel assistant chat (windowed history + capped output tokens)
 */
async function aiTravelChat(messages, context = {}) {
  const apiKey = config.geminiApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('MISSING_API_KEY: Gemini API key is not configured.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const activeModelName = config.geminiModel || 'gemini-3.6-flash';
  const model = genAI.getGenerativeModel({
    model: activeModelName,
    generationConfig: {
      maxOutputTokens: 600,
      temperature: 0.5,
    },
  });

  const systemInstruction = `TravelMate AI concierge. Trip:${context.tripTitle || 'General'}|Destinations:${context.destinations ? JSON.stringify(context.destinations) : 'Any'}|Currency:${context.currency || 'USD'}. Reply concisely with markdown bullets; never claim live bookings.`;

  const recentMessages = Array.isArray(messages) ? messages.slice(-8) : [];
  const conversationText = recentMessages
    .map(m => `${m.role === 'user' ? 'U' : 'A'}: ${m.content}`)
    .join('\n');

  const fullPrompt = `${systemInstruction}\n${conversationText}\nA:`;

  const result = await model.generateContent(fullPrompt);
  return result.response.text();
}

/**
 * Real-time Indian State destination & attraction generator powered by Gemini AI
 */
async function generateStateDestinations(stateName) {
  const {
    CURATED_STATE_DESTINATIONS,
    getCuratedStateDestinations,
    resolveDestinationImage,
  } = require('./indiaTravelData');

  // Serve from curated catalog directly when covered to avoid unnecessary Gemini token calls
  const normalizedState = String(stateName || '').toLowerCase().trim();
  const hasCuratedMatch = Object.keys(CURATED_STATE_DESTINATIONS || {}).some(
    (key) => key.toLowerCase() === normalizedState || normalizedState.includes(key.toLowerCase())
  );
  if (hasCuratedMatch) {
    return getCuratedStateDestinations(stateName);
  }

  const apiKey = config.geminiApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.warn('[AI Service] No Gemini API key found, using curated India catalog for', stateName);
    return getCuratedStateDestinations(stateName);
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const activeModelName = config.geminiModel || 'gemini-3.6-flash';
    const model = genAI.getGenerativeModel({
      model: activeModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.3,
        maxOutputTokens: 1200,
      },
    });

    const prompt = [
      `Return a JSON array of 3 top tourist cities/destinations in "${stateName}", India, each with 2 real attractions and GPS coords. Keep descriptions to 1 concise sentence.`,
      `Schema:[{"name":str,"city":"${stateName}","country":"India","description":str,"latitude":num,"longitude":num,"estimatedBudgetPerDay":num,"currency":"INR","category":"heritage|hill_station|beach|spiritual|wildlife|adventure|cultural|nature","tags":[str],"isPopular":true,"attractions":[{"name":str,"description":str,"category":"landmark|nature|museum|spiritual","estimatedCost":num,"currency":"INR","estimatedDurationHours":num,"latitude":num,"longitude":num,"rating":num,"openingHours":"HH:MM - HH:MM"}]}]`,
    ].join('\n');

    const result = await model.generateContent(prompt);
    const text = result.response.text();
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((item) => ({
        ...item,
        imageUrl: resolveDestinationImage(item.name, stateName, item.category),
      }));
    }
    return getCuratedStateDestinations(stateName);
  } catch (err) {
    console.warn(`[AI Service] Real-time generation for ${stateName} fell back to curated:`, err.message);
    return getCuratedStateDestinations(stateName);
  }
}

module.exports = {
  generateItineraryPlan,
  aiTravelChat,
  generateStateDestinations,
  generatedItinerarySchema,
};
