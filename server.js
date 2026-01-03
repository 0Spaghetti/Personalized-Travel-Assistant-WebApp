// server.js

import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';
import fetch from 'node-fetch'; // Ensure node-fetch is installed
import * as chrono from 'chrono-node';
import { GoogleGenerativeAI } from '@google/generative-ai';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5070;
const googleApiKey = process.env.GOOGLE_API_KEY;
const openAI_API_KEY = process.env.OPENAI_API_KEY;
const geminiApiKey = process.env.GEMINI_API_KEY;

// In-memory session store; replace with Redis or another store for production
const userSessions = new Map();

// Serve static files from the 'public' folder
app.use(express.static(path.join(path.resolve(), 'public')));

// Middleware to parse JSON bodies
app.use(express.json());

// Define lists for entity differentiation
const continents = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Australia/Oceania', 'Antarctica'];
const countriesByContinent = {
    'Africa': ['Nigeria', 'Egypt', 'South Africa', 'Kenya', 'Morocco'],
    'Asia': ['China', 'India', 'Japan', 'South Korea', 'Thailand'],
    'Europe': ['France', 'Germany', 'Italy', 'Spain', 'United Kingdom'],
    'North America': ['United States', 'Canada', 'Mexico', 'Cuba', 'Jamaica'],
    'South America': ['Brazil', 'Argentina', 'Chile', 'Peru', 'Colombia'],
    'Australia/Oceania': ['Australia', 'New Zealand', 'Fiji', 'Papua New Guinea', 'Samoa'],
    'Antarctica': ['N/A'] // No countries in Antarctica
};
const allCountries = Object.values(countriesByContinent).flat();

/**
 * Synonym mapping for user preferences.
 */
const preferenceSynonyms = {
    'cultural': 'culture',
    'outdoor': 'nature',
    'relaxing': 'relaxation',
    'relaxation': 'relaxation',
    'adventurous': 'adventure',
    'nature': 'nature',
    'foodie': 'food',
    'foodies': 'food',
    'family-friendly': 'family',
    'family': 'family',
    'historical': 'history',
    'artistic': 'art',
    'art': 'art',
    'science': 'science',
    'sports': 'sports',
    'nightlife': 'nightlife',
    'wellness': 'wellness',
    'shopping': 'shopping',
    'sightseeing': 'sightseeing',
    'entertainment': 'entertainment',
    // Add more synonyms as needed
};

/**
 * Preference keywords mapping for fetching activities.
 */
const preferenceKeywords = {
    adventure: ['hiking', 'rafting', 'skydiving', 'rock climbing', 'ziplining', 'caving'],
    relaxation: ['spa', 'beach', 'park', 'yoga', 'meditation center', 'hot spring'],
    culture: ['museum', 'historical site', 'art gallery', 'theater', 'cultural festival', 'opera house'],
    sightseeing: ['landmark', 'tourist attraction', 'viewpoint', 'scenic drive', 'observation deck', 'monument'],
    food: ['restaurant', 'food market', 'wine tasting', 'brewery', 'street food', 'local cuisine'],
    nature: ['national park', 'botanical garden', 'wildlife sanctuary', 'nature reserve', 'waterfall', 'forest'],
    shopping: ['shopping mall', 'boutique', 'flea market', 'souvenir shop', 'craft market', 'antique store'],
    nightlife: ['nightclub', 'bar', 'live music venue', 'casino', 'pub', 'comedy club'],
    wellness: ['spa', 'massage center', 'yoga retreat', 'meditation retreat', 'fitness center', 'wellness center'],
    sports: ['golf course', 'tennis court', 'sports arena', 'football stadium', 'cycling track', 'surfing spot'],
    family: ['amusement park', 'zoo', 'aquarium', 'children’s museum', 'family resort', 'mini golf'],
    history: ['castle', 'fort', 'historical landmark', 'war memorial', 'ancient ruins', 'archaeological site'],
    art: ['art gallery', 'art museum', 'sculpture park', 'public art installation', 'artist studio tour'],
    science: ['science museum', 'planetarium', 'observatory', 'science center', 'technology park'],
    water_sports: ['surfing', 'snorkeling', 'scuba diving', 'jet skiing', 'paddleboarding', 'kayaking'],
    winter_sports: ['ski resort', 'snowboarding', 'ice skating', 'snowmobiling', 'sledding', 'cross-country skiing'],
    entertainment: ['theme park', 'cinema', 'concert hall', 'theater', 'arcade', 'bowling alley']
    // Add more mappings as needed
};

/**
 * Reusable function to make Google API requests.
 */
async function fetchGoogleAPI(endpoint, params = {}) {
    const url = new URL(`https://maps.googleapis.com/maps/api/${endpoint}`);
    url.search = new URLSearchParams({ ...params, key: googleApiKey });

    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`Failed to fetch from ${url}: ${response.statusText}`);
        }
        return await response.json();
    } catch (error) {
        console.error(`Error fetching Google API: ${error.message}`);
        throw error;
    }
}

/**
 * Reusable error response handler.
 */
function handleErrorResponse(res, message, details = null) {
    res.status(500).json({ error: message, details });
}

/**
 * Session management functions to get and set user session.
 */
function getUserSession(sessionId) {
    return userSessions.get(sessionId) || { history: [], itineraryPrompted: false };
}

function setUserSession(sessionId, sessionData) {
    userSessions.set(sessionId, sessionData);
}

/**
 * Function to match user input with destinations.
 */
function matchDestination(input) {
    const allDestinations = allCountries.concat(continents);
    return allDestinations.find(destination => destination.toLowerCase() === input.toLowerCase());
}

/**
 * Function to extract country from geocode result.
 */
function extractCountry(geocodeResult) {
    const addressComponents = geocodeResult.address_components;
    const countryComponent = addressComponents.find(component => component.types.includes('country'));
    return countryComponent ? countryComponent.long_name : null;
}

/**
 * Function to extract continent from country.
 */
function extractContinent(country) {
    for (const [continent, countries] of Object.entries(countriesByContinent)) {
        if (countries.includes(country)) {
            return continent;
        }
    }
    return null;
}

/**
 * Endpoint to fetch Google API key (for client-side use like Google Maps JavaScript API).
 */
app.get('/api/key', (req, res) => {
    if (!googleApiKey) {
        return res.status(500).json({ error: 'API key not found' });
    }
    res.json({ apiKey: googleApiKey });
});

/**
 * Endpoint to fetch list of countries based on continent.
 */
app.get('/api/countries', async (req, res) => {
    const { continent } = req.query;

    if (!continent) {
        return res.status(400).json({ error: 'Missing continent parameter.' });
    }

    const countries = countriesByContinent[continent];

    if (!countries) {
        return res.status(400).json({ error: 'Invalid continent parameter.' });
    }

    res.json(countries);
});

/**
 * Endpoint to fetch list of cities based on country.
 */
app.get('/api/cities', async (req, res) => {
    const { country } = req.query;

    if (!country) {
        return res.status(400).json({ error: 'Missing country parameter.' });
    }

    // For simplicity, using a predefined list of cities per country.
    const citiesByCountry = {
        'Nigeria': ['Lagos', 'Abuja', 'Kano', 'Ibadan', 'Port Harcourt'],
        'Egypt': ['Cairo', 'Alexandria', 'Giza', 'Luxor', 'Aswan'],
        'South Africa': ['Johannesburg', 'Cape Town', 'Durban', 'Pretoria', 'Port Elizabeth'],
        'Kenya': ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Eldoret'],
        'Morocco': ['Casablanca', 'Marrakech', 'Rabat', 'Fes', 'Tangier'],
        'China': ['Beijing', 'Shanghai', 'Guangzhou', 'Shenzhen', 'Chengdu'],
        'India': ['Delhi', 'Mumbai', 'Bangalore', 'Chennai', 'Kolkata'],
        'Japan': ['Tokyo', 'Osaka', 'Kyoto', 'Nagoya', 'Sapporo'],
        'South Korea': ['Seoul', 'Busan', 'Incheon', 'Daegu', 'Daejeon'],
        'Thailand': ['Bangkok', 'Chiang Mai', 'Phuket', 'Pattaya', 'Krabi'],
        'France': ['Paris', 'Lyon', 'Marseille', 'Nice', 'Toulouse'],
        'Germany': ['Berlin', 'Munich', 'Frankfurt', 'Hamburg', 'Cologne'],
        'Italy': ['Rome', 'Milan', 'Venice', 'Florence', 'Naples'],
        'Spain': ['Madrid', 'Barcelona', 'Valencia', 'Seville', 'Bilbao'],
        'United Kingdom': ['London', 'Manchester', 'Birmingham', 'Edinburgh', 'Glasgow'],
        'United States': ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Miami'],
        'Canada': ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa'],
        'Mexico': ['Mexico City', 'Guadalajara', 'Monterrey', 'Cancún', 'Puebla'],
        'Cuba': ['Havana', 'Santiago de Cuba', 'Camagüey', 'Holguín', 'Santa Clara'],
        'Jamaica': ['Kingston', 'Montego Bay', 'Spanish Town', 'Portmore', 'Ocho Rios'],
        'Brazil': ['São Paulo', 'Rio de Janeiro', 'Brasília', 'Salvador', 'Fortaleza'],
        'Argentina': ['Buenos Aires', 'Córdoba', 'Rosario', 'Mendoza', 'La Plata'],
        'Chile': ['Santiago', 'Valparaíso', 'Concepción', 'La Serena', 'Antofagasta'],
        'Peru': ['Lima', 'Cusco', 'Arequipa', 'Trujillo', 'Chiclayo'],
        'Colombia': ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Cartagena'],
        'Australia': ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'],
        'New Zealand': ['Auckland', 'Wellington', 'Christchurch', 'Hamilton', 'Tauranga'],
        'Fiji': ['Suva', 'Nadi', 'Lautoka', 'Ba'],
        'Papua New Guinea': ['Port Moresby', 'Lae', 'Mount Hagen', 'Madang', 'Wewak'],
        'Samoa': ['Apia', 'Vaitele', 'Mulinu’u', 'Faleula', 'Vaitogi'],
        'N/A': ['Antarctica'] // Placeholder for Antarctica
    };

    const cities = citiesByCountry[country];

    if (!cities) {
        return res.status(400).json({ error: 'Invalid country parameter.' });
    }

    res.json(cities);
});

/**
 * Chat Endpoint with Intent Detection and Structured Responses
 */
app.post('/api/chat', async (req, res) => {
    const { message, sessionId } = req.body;

    let currentSessionId = sessionId || uuidv4();
    let sessionData = getUserSession(currentSessionId);

    console.log(`\n[Session Start] ID: ${currentSessionId}`);
    console.log(`Incoming Message: "${message}"`);
    console.log(`Current Session Data:`, sessionData);

    // Append the user's message to the history
    sessionData.history.push({ role: 'user', content: message });
    sessionData.rawMessage = message; // Store raw message for date parsing

    try {
        // If sessionData doesn't have a step, start with 'greeting'
        if (!sessionData.step) {
            sessionData.step = 'greeting';
            setUserSession(currentSessionId, sessionData);
            console.log(`[Session ${currentSessionId}] Set step to 'greeting'`);
            return res.json({
                type: 'prompt',
                message: 'Hello! How can I assist you today with travel planning?',
                sessionId: currentSessionId,
                options: ['I want to plan a trip', 'Tell me about popular destinations']
            });
        }

        // Handle the message based on the current step
        const step = sessionData.step;
        console.log(`[Session ${currentSessionId}] Current Step: ${step}`);

        switch (step) {
            case 'greeting':
                await handleGreeting(sessionData, currentSessionId, message, res);
                break;

            case 'verify_destination':
                await handleVerifyDestination(sessionData, currentSessionId, res);
                break;

            case 'clarify_city':
                await handleClarifyCity(sessionData, currentSessionId, message, res);
                break;

            case 'select_continent':
                await handleSelectContinent(sessionData, currentSessionId, message, res);
                break;

            case 'select_country':
                await handleSelectCountry(sessionData, currentSessionId, message, res);
                break;

            case 'select_city':
                await handleSelectCity(sessionData, currentSessionId, message, res);
                break;

            case 'transportation_mode':
                await handleTransportationMode(sessionData, currentSessionId, message, res);
                break;

            case 'departure_date':
                await handleDepartureDate(sessionData, currentSessionId, message, res);
                break;

            case 'return_date':
                await handleReturnDate(sessionData, currentSessionId, message, res);
                break;

            case 'preferences':
                await handlePreferences(sessionData, currentSessionId, message, res);
                break;

            case 'confirmation':
                await handleConfirmation(sessionData, currentSessionId, message, res);
                break;

            case 'itinerary_provided':
                await handleItineraryProvided(sessionData, currentSessionId, message, res);
                break;

            case 'generate_itinerary':
                await handleGenerateItinerary(sessionData, currentSessionId, message, res);
                break;

            default:
                console.warn(`[Session ${currentSessionId}] Unknown step: ${step}`);
                // Reset session or provide a fallback
                userSessions.delete(currentSessionId);
                return res.json({
                    type: 'prompt',
                    message: 'Something went wrong. Let\'s start over. How can I assist you today with travel planning?',
                    sessionId: currentSessionId,
                    options: ['I want to plan a trip', 'Tell me about popular destinations']
                });
        }

    } catch (error) {
        console.error(`Error in /api/chat [Session ${currentSessionId}]:`, error.message);
        if (error.message.includes('No valid preferences')) {
            return res.json({
                type: 'error',
                message: 'It seems like your preferences didn\'t match any available options. Please select different preferences from the provided options.',
                sessionId: currentSessionId
            });
        }
        handleErrorResponse(res, 'Failed to process your request.', error.message);
    }
});

/**
 * Handler Functions for Each Conversation Step
 */

/**
 * Handle 'greeting' step
 */
async function handleGreeting(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'greeting' step with message: "${message}"`);
    // Try to match the message with a destination
    const matchedDestination = matchDestination(message);
    if (matchedDestination) {
        sessionData.city = matchedDestination;
        sessionData.step = 'verify_destination';
        setUserSession(sessionId, sessionData);
        console.log(`[Session ${sessionId}] Matched destination: ${matchedDestination}`);
        // Append assistant's response to history
        const responseMessage = `Great! Let me verify the destination for you.`;
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'prompt',
            message: responseMessage,
            sessionId: sessionId,
            options: [] // No options; will handle in 'verify_destination'
        });
    } else if (message.toLowerCase() === 'i want to plan a trip') {
        sessionData.step = 'select_continent';
        setUserSession(sessionId, sessionData);
        console.log(`[Session ${sessionId}] User wants to plan a trip. Set step to 'select_continent'`);
        const responseMessage = 'Great! Which continent are you interested in?';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'prompt',
            message: responseMessage,
            sessionId: sessionId,
            options: continents
        });
    } else if (message.toLowerCase() === 'tell me about popular destinations') {
        // Use OpenAI to suggest popular destinations
        const aiResponse = await handleOpenAIResponse(sessionData, message);
        console.log(`[Session ${sessionId}] OpenAI Response:`, aiResponse);
        // Append OpenAI's response to history
        sessionData.history.push({ role: 'assistant', content: aiResponse.message });
        if (aiResponse.options && aiResponse.options.length > 0) {
            return res.json({
                type: 'prompt',
                message: aiResponse.message,
                sessionId: sessionId,
                options: aiResponse.options
            });
        } else {
            return res.json({
                type: 'ai',
                message: aiResponse.message,
                sessionId: sessionId
            });
        }
    } else {
        // Use OpenAI to handle the message
        const aiResponse = await handleOpenAIResponse(sessionData, message);
        console.log(`[Session ${sessionId}] OpenAI Response:`, aiResponse);
        // Append OpenAI's response to history
        sessionData.history.push({ role: 'assistant', content: aiResponse.message });
        // Analyze AI's message with Google NLP
        const entities = await analyzeEntities(aiResponse.message);
        console.log(`[Session ${sessionId}] Extracted entities:`, entities);

        // Update session parameters based on entities
        sessionData = extractAndUpdateParameters(entities, sessionData);
        setUserSession(sessionId, sessionData);
        console.log(`[Session ${sessionId}] Updated session data:`, sessionData);
        if (aiResponse.options && aiResponse.options.length > 0) {
            return res.json({
                type: 'prompt',
                message: aiResponse.message,
                sessionId: sessionId,
                options: aiResponse.options
            });
        } else {
            return res.json({
                type: 'ai',
                message: aiResponse.message,
                sessionId: sessionId
            });
        }
    }
}

/**
 * Handle 'verify_destination' step
 */
async function handleVerifyDestination(sessionData, sessionId, res) {
    const city = sessionData.city;
    console.log(`[Session ${sessionId}] Verifying destination: ${city}`);

    const geocodeData = await fetchGoogleAPI('geocode/json', { address: city });
    console.log(`[Session ${sessionId}] Geocode Data:`, geocodeData);

    if (geocodeData.status === 'OK') {
        const results = geocodeData.results;
        if (results.length === 1) {
            const result = results[0];
            sessionData.country = extractCountry(result);
            sessionData.continent = extractContinent(sessionData.country);
            sessionData.step = 'transportation_mode';
            setUserSession(sessionId, sessionData);
            console.log(`[Session ${sessionId}] Destination verified: ${city}, ${sessionData.country}, ${sessionData.continent}`);
            // Append assistant's response to history
            const responseMessage = `Great! How would you like to travel to ${city}?`;
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            return res.json({
                type: 'prompt',
                message: responseMessage,
                sessionId: sessionId,
                options: ['Flying', 'Driving', 'Public Transport', 'Other']
            });
        } else if (results.length > 1) {
            // Ambiguous city name, ask for clarification
            const options = results.map(r => r.formatted_address);
            sessionData.step = 'clarify_city';
            sessionData.possibleCities = options;
            setUserSession(sessionId, sessionData);
            console.log(`[Session ${sessionId}] Ambiguous destination. Providing options:`, options);
            const responseMessage = `Which ${city} are you referring to?`;
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            return res.json({
                type: 'prompt',
                message: responseMessage,
                sessionId: sessionId,
                options: options
            });
        } else {
            // No results found
            console.warn(`[Session ${sessionId}] No results found for city: ${city}`);
            const responseMessage = `I couldn't find the city ${city}. Please try again.`;
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            return res.json({
                type: 'error',
                message: responseMessage,
                sessionId: sessionId
            });
        }
    } else {
        // Error with geocoding
        console.error(`[Session ${sessionId}] Geocoding error for city: ${city}`);
        const responseMessage = `There was an error finding ${city}. Please try again.`;
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }
}

/**
 * Handle 'clarify_city' step
 */
async function handleClarifyCity(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'clarify_city' with message: "${message}"`);

    if (sessionData.possibleCities && sessionData.possibleCities.includes(message)) {
        const selectedCity = message;
        console.log(`[Session ${sessionId}] User selected city: ${selectedCity}`);
        const geocodeData = await fetchGoogleAPI('geocode/json', { address: selectedCity });
        console.log(`[Session ${sessionId}] Geocode Data for selected city:`, geocodeData);

        if (geocodeData.status === 'OK' && geocodeData.results.length > 0) {
            const result = geocodeData.results[0];
            sessionData.city = selectedCity;
            sessionData.country = extractCountry(result);
            sessionData.continent = extractContinent(sessionData.country);
            sessionData.step = 'transportation_mode';
            setUserSession(sessionId, sessionData);
            console.log(`[Session ${sessionId}] Clarified destination: ${selectedCity}, ${sessionData.country}, ${sessionData.continent}`);
            // Append assistant's response to history
            const responseMessage = `Great! How would you like to travel to ${selectedCity}?`;
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            return res.json({
                type: 'prompt',
                message: responseMessage,
                sessionId: sessionId,
                options: ['Flying', 'Driving', 'Public Transport', 'Other']
            });
        } else {
            console.error(`[Session ${sessionId}] Geocoding error for selected city: ${selectedCity}`);
            const responseMessage = `There was an error with the city ${selectedCity}. Please try again.`;
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            return res.json({
                type: 'error',
                message: responseMessage,
                sessionId: sessionId
            });
        }
    } else {
        console.warn(`[Session ${sessionId}] Invalid city option selected: "${message}"`);
        const responseMessage = `Please select a valid option.`;
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }
}

/**
 * Handle 'select_continent' step
 */
async function handleSelectContinent(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'select_continent' with message: "${message}"`);

    if (!continents.includes(message)) {
        console.warn(`[Session ${sessionId}] Invalid continent selected: "${message}"`);
        const responseMessage = 'Please select a valid continent from the options provided.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.continent = message;
    sessionData.step = 'select_country';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Selected continent: ${message}`);

    // Fetch countries based on selected continent
    const countries = countriesByContinent[message];
    if (countries.length === 0) {
        console.warn(`[Session ${sessionId}] No countries found for continent: ${message}`);
        const responseMessage = 'No countries found for the selected continent.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    const responseMessage = `Awesome! Which country in ${message} are you thinking of?`;
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'prompt',
        message: responseMessage,
        sessionId: sessionId,
        options: countries
    });
}

/**
 * Handle 'select_country' step
 */
async function handleSelectCountry(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'select_country' with message: "${message}"`);

    const validCountries = countriesByContinent[sessionData.continent];
    if (!validCountries.includes(message)) {
        console.warn(`[Session ${sessionId}] Invalid country selected: "${message}"`);
        const responseMessage = `Please select a valid country from the options provided for ${sessionData.continent}.`;
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.country = message;
    sessionData.step = 'select_city';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Selected country: ${message}`);

    // Fetch cities based on selected country
    const cities = await getCitiesByCountry(message);
    if (cities.length === 0) {
        console.warn(`[Session ${sessionId}] No cities found for country: ${message}`);
        const responseMessage = 'No cities found for the selected country.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    const responseMessage = `Which city in ${message} would you like to visit?`;
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'prompt',
        message: responseMessage,
        sessionId: sessionId,
        options: cities
    });
}

/**
 * Handle 'select_city' step
 */
async function handleSelectCity(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'select_city' with message: "${message}"`);

    // For simplicity, accept any city from the fetched list
    sessionData.city = message;
    sessionData.step = 'transportation_mode';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Selected city: ${message}`);

    const responseMessage = `How would you like to travel to ${message}?`;
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'prompt',
        message: responseMessage,
        sessionId: sessionId,
        options: ['Flying', 'Driving', 'Public Transport', 'Other']
    });
}

/**
 * Handle 'transportation_mode' step
 */
async function handleTransportationMode(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'transportation_mode' with message: "${message}"`);

    // Validate transportation mode
    const validModes = ['Flying', 'Driving', 'Public Transport', 'Other'];
    if (!validModes.includes(message)) {
        console.warn(`[Session ${sessionId}] Invalid transportation mode selected: "${message}"`);
        const responseMessage = 'Please select a valid transportation mode from the options provided.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.transportation_mode = message;
    sessionData.step = 'departure_date';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Selected transportation mode: ${message}`);

    const responseMessage = 'When would you like to start your trip? Please select the departure date.';
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'input',
        message: responseMessage,
        sessionId: sessionId,
        inputType: 'date'
    });
}

/**
 * Handle 'departure_date' step
 */
async function handleDepartureDate(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'departure_date' with message: "${message}"`);

    // Validate date
    if (!isValidDate(message)) {
        console.warn(`[Session ${sessionId}] Invalid departure date provided: "${message}"`);
        const responseMessage = 'Please provide a valid departure date in YYYY-MM-DD format.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.departure_date = message;
    sessionData.step = 'return_date';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Set departure date: ${message}`);

    const responseMessage = 'And when would you like to return? Please select the return date.';
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'input',
        message: responseMessage,
        sessionId: sessionId,
        inputType: 'date'
    });
}

/**
 * Handle 'return_date' step
 */
async function handleReturnDate(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'return_date' with message: "${message}"`);

    // Validate date
    if (!isValidDate(message)) {
        console.warn(`[Session ${sessionId}] Invalid return date provided: "${message}"`);
        const responseMessage = 'Please provide a valid return date in YYYY-MM-DD format.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    const departure = new Date(sessionData.departure_date);
    const returnDate = new Date(message);
    if (returnDate < departure) {
        console.warn(`[Session ${sessionId}] Return date (${message}) is before departure date (${sessionData.departure_date})`);
        const responseMessage = 'Return date cannot be before departure date.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.return_date = message;
    sessionData.step = 'preferences';
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Set return date: ${message}`);

    const responseMessage = 'Do you have any preferences for your trip? (e.g., budget, activities, accommodation type)';
    sessionData.history.push({ role: 'assistant', content: responseMessage });
    return res.json({
        type: 'prompt',
        message: responseMessage,
        sessionId: sessionId,
        options: [
            'Adventure', 'Relaxation', 'Culture', 'Sightseeing',
            'Food', 'Nature', 'Shopping', 'Nightlife',
            'Wellness', 'Sports', 'Family', 'History',
            'Art', 'Science', 'Water Sports', 'Winter Sports', 'Entertainment'
        ]
    });
}

/**
 * Handle 'preferences' step
 */
async function handlePreferences(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'preferences' with message: "${message}"`);

    // Basic validation: ensure preferences are not empty
    if (!message || typeof message !== 'string') {
        console.warn(`[Session ${sessionId}] Invalid preferences provided.`);
        const responseMessage = 'Please provide your preferences for the trip.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }

    sessionData.preferences = message;
    sessionData.step = 'confirmation';
    sessionData.itineraryPrompted = true; // Set the itineraryPrompted flag to true
    setUserSession(sessionId, sessionData);
    console.log(`[Session ${sessionId}] Set preferences: ${message} and itineraryPrompted to true`);

    // Use OpenAI to generate a summary with options
    const summaryResponse = await generateSummary(sessionData);
    console.log(`[Session ${sessionId}] Summary Response:`, summaryResponse);

    // Append summary to history
    sessionData.history.push({ role: 'assistant', content: summaryResponse.message });

    return res.json({
        type: 'summary',
        message: summaryResponse.message,
        sessionId: sessionId,
        options: ['Yes', 'No']
    });
}

/**
 * Handle 'confirmation' step
 */
async function handleConfirmation(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'confirmation' with message: "${message}"`);

    if (message.toLowerCase() === 'yes') {
        // Proceed to generate itinerary
        try {
            const itinerary = await generateItinerary(sessionData);
            // Update session step to 'itinerary_provided'
            sessionData.step = 'itinerary_provided';
            setUserSession(sessionId, sessionData);
            console.log(`[Session ${sessionId}] Itinerary generated successfully.`);

            // Append itinerary message to history
            const responseMessage = 'Your personalized itinerary is ready! 🎉';
            sessionData.history.push({ role: 'assistant', content: responseMessage });

            return res.json({
                type: 'itinerary',
                message: responseMessage,
                itinerary: itinerary,
                sessionId: sessionId,
                options: ['Modify Itinerary', 'Start Over', 'End Session']
            });
        } catch (itineraryError) {
            console.error(`[Session ${sessionId}] Error generating itinerary:`, itineraryError.message);
            const responseMessage = 'I\'m sorry, I couldn\'t generate an itinerary based on your preferences. Please try adjusting your preferences.';
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            sessionData.itineraryPrompted = false; // Reset the flag to allow retry
            setUserSession(sessionId, sessionData);
            return res.json({
                type: 'error',
                message: responseMessage,
                sessionId: sessionId
            });
        }
    } else if (message.toLowerCase() === 'create a 10-day itinerary for me' || isItineraryRequest(message)) {
        // Directly generate itinerary without confirmation
        try {
            const itinerary = await generateItinerary(sessionData);
            // Update session step to 'itinerary_provided'
            sessionData.step = 'itinerary_provided';
            setUserSession(sessionId, sessionData);
            console.log(`[Session ${sessionId}] Itinerary generated successfully.`);

            // Append itinerary message to history
            const responseMessage = 'Your personalized itinerary is ready! 🎉';
            sessionData.history.push({ role: 'assistant', content: responseMessage });

            return res.json({
                type: 'itinerary',
                message: responseMessage,
                itinerary: itinerary,
                sessionId: sessionId,
                options: ['Modify Itinerary', 'Start Over', 'End Session']
            });
        } catch (itineraryError) {
            console.error(`[Session ${sessionId}] Error generating itinerary:`, itineraryError.message);
            const responseMessage = 'I\'m sorry, I couldn\'t generate an itinerary based on your preferences. Please try adjusting your preferences.';
            sessionData.history.push({ role: 'assistant', content: responseMessage });
            sessionData.itineraryPrompted = false; // Reset the flag to allow retry
            setUserSession(sessionId, sessionData);
            return res.json({
                type: 'error',
                message: responseMessage,
                sessionId: sessionId
            });
        }
    } else {
        // Reset conversation or handle accordingly
        userSessions.delete(sessionId);
        console.log(`[Session ${sessionId}] User declined itinerary creation. Session reset.`);
        const responseMessage = 'Sure, let\'s make some changes. How would you like to proceed?';
        return res.json({
            type: 'prompt',
            message: responseMessage,
            sessionId: sessionId,
            options: ['Start Over', 'Modify Preferences', 'Cancel']
        });
    }
}

/**
 * Handle 'itinerary_provided' step
 */
async function handleItineraryProvided(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'itinerary_provided' with message: "${message}"`);

    if (message === 'Modify Itinerary') {
        // Allow user to modify preferences
        sessionData.step = 'preferences';
        sessionData.itineraryPrompted = false; // Reset the itineraryPrompted flag to false
        setUserSession(sessionId, sessionData);
        console.log(`[Session ${sessionId}] User chose to modify itinerary. Set step to 'preferences' and itineraryPrompted to false.`);
        const responseMessage = 'What would you like to change in your preferences?';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'prompt',
            message: responseMessage,
            sessionId: sessionId,
            options: ['Change Dates', 'Change Destination', 'Change Transportation', 'Change Preferences']
        });
    } else if (message === 'Start Over') {
        // Reset session data
        userSessions.delete(sessionId);
        console.log(`[Session ${sessionId}] User chose to start over. Session reset.`);
        const responseMessage = 'Sure, let\'s start over. How can I assist you today with travel planning?';
        return res.json({
            type: 'prompt',
            message: responseMessage,
            sessionId: sessionId,
            options: ['I want to plan a trip', 'Tell me about popular destinations']
        });
    } else if (message === 'End Session') {
        // End the session gracefully
        userSessions.delete(sessionId);
        console.log(`[Session ${sessionId}] User ended the session.`);
        const responseMessage = 'Thank you for using our travel planning service. Have a great day!';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'ai',
            message: responseMessage,
            sessionId: sessionId
        });
    } else {
        console.warn(`[Session ${sessionId}] Invalid option selected in 'itinerary_provided' step: "${message}"`);
        const responseMessage = 'Please select one of the options.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }
}

/**
 * Handle 'generate_itinerary' step
 */
async function handleGenerateItinerary(sessionData, sessionId, message, res) {
    console.log(`[Session ${sessionId}] Handling 'generate_itinerary' with message: "${message}"`);

    // Directly generate itinerary
    try {
        const itinerary = await generateItinerary(sessionData);
        // Update session step to 'itinerary_provided'
        sessionData.step = 'itinerary_provided';
        setUserSession(sessionId, sessionData);
        console.log(`[Session ${sessionId}] Itinerary generated successfully.`);

        // Append itinerary message to history
        const responseMessage = 'Your personalized itinerary is ready! 🎉';
        sessionData.history.push({ role: 'assistant', content: responseMessage });

        return res.json({
            type: 'itinerary',
            message: responseMessage,
            itinerary: itinerary,
            sessionId: sessionId,
            options: ['Modify Itinerary', 'Start Over', 'End Session']
        });
    } catch (itineraryError) {
        console.error(`[Session ${sessionId}] Error generating itinerary:`, itineraryError.message);
        const responseMessage = 'I\'m sorry, I couldn\'t generate an itinerary based on your preferences. Please try adjusting your preferences.';
        sessionData.history.push({ role: 'assistant', content: responseMessage });
        sessionData.itineraryPrompted = false; // Reset the flag to allow retry
        setUserSession(sessionId, sessionData);
        return res.json({
            type: 'error',
            message: responseMessage,
            sessionId: sessionId
        });
    }
}

/**
 * Function to validate date strings (YYYY-MM-DD)
 */
function isValidDate(dateString) {
    const regex = /^\d{4}-\d{2}-\d{2}$/;
    if (!regex.test(dateString)) return false;
    const date = new Date(dateString);
    return date instanceof Date && !isNaN(date);
}

/**
 * Function to fetch cities by country (redundant endpoint used earlier)
 */
async function getCitiesByCountry(country) {
    const citiesByCountry = {
        'Nigeria': ['Lagos', 'Abuja', 'Kano', 'Ibadan', 'Port Harcourt'],
        'Egypt': ['Cairo', 'Alexandria', 'Giza', 'Luxor', 'Aswan'],
        'South Africa': ['Johannesburg', 'Cape Town', 'Durban', 'Pretoria', 'Port Elizabeth'],
        'Kenya': ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Eldoret'],
        'Morocco': ['Casablanca', 'Marrakech', 'Rabat', 'Fes', 'Tangier'],
        'China': ['Beijing', 'Shanghai', 'Guangzhou', 'Shenzhen', 'Chengdu'],
        'India': ['Delhi', 'Mumbai', 'Bangalore', 'Chennai', 'Kolkata'],
        'Japan': ['Tokyo', 'Osaka', 'Kyoto', 'Nagoya', 'Sapporo'],
        'South Korea': ['Seoul', 'Busan', 'Incheon', 'Daegu', 'Daejeon'],
        'Thailand': ['Bangkok', 'Chiang Mai', 'Phuket', 'Pattaya', 'Krabi'],
        'France': ['Paris', 'Lyon', 'Marseille', 'Nice', 'Toulouse'],
        'Germany': ['Berlin', 'Munich', 'Frankfurt', 'Hamburg', 'Cologne'],
        'Italy': ['Rome', 'Milan', 'Venice', 'Florence', 'Naples'],
        'Spain': ['Madrid', 'Barcelona', 'Valencia', 'Seville', 'Bilbao'],
        'United Kingdom': ['London', 'Manchester', 'Birmingham', 'Edinburgh', 'Glasgow'],
        'United States': ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Miami'],
        'Canada': ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa'],
        'Mexico': ['Mexico City', 'Guadalajara', 'Monterrey', 'Cancún', 'Puebla'],
        'Cuba': ['Havana', 'Santiago de Cuba', 'Camagüey', 'Holguín', 'Santa Clara'],
        'Jamaica': ['Kingston', 'Montego Bay', 'Spanish Town', 'Portmore', 'Ocho Rios'],
        'Brazil': ['São Paulo', 'Rio de Janeiro', 'Brasília', 'Salvador', 'Fortaleza'],
        'Argentina': ['Buenos Aires', 'Córdoba', 'Rosario', 'Mendoza', 'La Plata'],
        'Chile': ['Santiago', 'Valparaíso', 'Concepción', 'La Serena', 'Antofagasta'],
        'Peru': ['Lima', 'Cusco', 'Arequipa', 'Trujillo', 'Chiclayo'],
        'Colombia': ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Cartagena'],
        'Australia': ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'],
        'New Zealand': ['Auckland', 'Wellington', 'Christchurch', 'Hamilton', 'Tauranga'],
        'Fiji': ['Suva', 'Nadi', 'Lautoka', 'Ba'],
        'Papua New Guinea': ['Port Moresby', 'Lae', 'Mount Hagen', 'Madang', 'Wewak'],
        'Samoa': ['Apia', 'Vaitele', 'Mulinu’u', 'Faleula', 'Vaitogi'],
        'N/A': ['Antarctica'] // Placeholder for Antarctica
    };

    return citiesByCountry[country] || [];
}

/**
 * Function to analyze text using Google Natural Language API and extract entities.
 * @param {string} text - The text to analyze.
 * @returns {Array} - Array of extracted entities.
 */
async function analyzeEntities(text) {
    const apiUrl = `https://language.googleapis.com/v1/documents:analyzeEntities?key=${googleApiKey}`;

    const document = {
        content: text,
        type: 'PLAIN_TEXT',
    };

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                document,
                encodingType: 'UTF8',
            }),
        });

        if (!response.ok) {
            const errorData = await response.json();
            console.error('Google NLP API Error:', errorData);
            throw new Error(`Failed to analyze message: ${response.statusText}`);
        }

        const result = await response.json();

        // Extract and return entities
        return result.entities
            .map(entity => ({
                name: entity.name.toLowerCase(),
                type: entity.type,
                salience: entity.salience,
            }))
            .sort((a, b) => b.salience - a.salience); // Sort by importance
    } catch (error) {
        console.error('Error in analyzeEntities:', error.message);
        throw error;
    }
}

/**
 * Function to extract and update session parameters based on entities.
 * @param {Array} entities - Array of extracted entities.
 * @param {Object} sessionData - Current session data.
 * @returns {Object} - Updated session data.
 */
function extractAndUpdateParameters(entities, sessionData) {
    let parameters = {
        location: sessionData.location || null,
        type: sessionData.type || null,
        activity: sessionData.activity || null,
        startDate: sessionData.startDate || null,
        endDate: sessionData.endDate || null,
        preferences: sessionData.preferences || null,
    };

    // Define a list of generic terms to help differentiate entities
    const genericTerms = ['hotel', 'restaurant', 'museum', 'park', 'store'];

    // Keep track of current location salience
    let currentLocationSalience = 0;

    // Process each entity
    entities.forEach(entity => {
        switch (entity.type) {
            case 'LOCATION':
                if (genericTerms.includes(entity.name.toLowerCase())) {
                    parameters.type = parameters.type || entity.name;
                } else {
                    // Only set location if salience is higher
                    if (!parameters.location || entity.salience > currentLocationSalience) {
                        parameters.location = entity.name;
                        currentLocationSalience = entity.salience;
                    }
                }
                break;
            case 'OTHER':
                // Differentiate between preferences and activities
                if (
                    entity.name.includes('relax') ||
                    entity.name.includes('adventure') ||
                    entity.name.includes('culture') ||
                    entity.name.includes('sightseeing')
                ) {
                    parameters.preferences = entity.name;
                }
                break;
            // Add more cases as needed
            default:
                break;
        }
    });

    // Parse dates using chrono
    const parsedDates = chrono.parse(sessionData.rawMessage || '');
    parsedDates.forEach(dateResult => {
        if (dateResult.end) {
            const startDate = dateResult.start.date();
            const endDate = dateResult.end.date();
            parameters.startDate = startDate.toISOString().split('T')[0];
            parameters.endDate = endDate.toISOString().split('T')[0];
        } else {
            const parsedDate = dateResult.start.date();
            const isoDate = parsedDate.toISOString().split('T')[0];
            if (!parameters.startDate) {
                parameters.startDate = isoDate;
            } else if (!parameters.endDate) {
                parameters.endDate = isoDate;
            }
        }
    });

    // Merge updated parameters into session data
    sessionData = { ...sessionData, ...parameters };
    return sessionData;
}


/**
 * Function to handle OpenAI responses for general inquiries
 * @param {Object} sessionData - The current session data
 * @param {string} userMessage - The user's message
 * @returns {Object} - An object containing the AI's message and optional response options
 */
async function handleOpenAIResponse(sessionData, userMessage) {
    // Incorporate conversation history into the prompt
    const conversationHistory = sessionData.history
        .map(
            (msg) =>
                `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`
        )
        .join('\n');

    // Define the prompt with conversation history and session data
    const prompt = ` 
    You are a helpful travel assistant creating personalized itineraries for trips. 
    
    Here is the conversation history:
    
    ${conversationHistory}
    
    Session Data:
    - Travel Type: ${sessionData.travel_type || 'Not specified'}
    - Continent: ${sessionData.continent || 'Not specified'}
    - Country: ${sessionData.country || 'Not specified'}
    - City: ${sessionData.city || 'Not specified'}
    - Transportation Mode: ${sessionData.transportation_mode || 'Not specified'}
    - Departure Date: ${sessionData.departure_date || 'Not specified'}
    - Return Date: ${sessionData.return_date || 'Not specified'}
    - Preferences: ${sessionData.preferences || 'Not specified'}
    
    User Message:
    ${userMessage}
    
    Please respond with a JSON object containing two fields:
    - "message": [Your response message]
    - "options": [An array of options for the next step]
    
    Ensure the response is strictly in JSON format without any additional text.
    When providing an itinerary, please use the following format:

    Itinerary Format:

    {
        "day": 1,
        "activities": [
            { "name": "Arrival at Cape Town International Airport", "time": "Morning" },
            { "name": "Table Mountain Aerial Cableway", "time": "Afternoon" }
        ]
        - Add more days and activities dynamically as needed 
    }
    
    Example:
    {
        "message": "Your personalized itinerary is ready! 🎉",
        "options": ["Modify Itinerary", "Start Over", "End Session"]
    }
    `;


    if (!geminiApiKey) {
        console.error('GEMINI_API_KEY is not set');
        return { message: 'AI service is not configured. Please set GEMINI_API_KEY.', options: [] };
    }
    try {
        const genAI = new GoogleGenerativeAI(geminiApiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
        const result = await model.generateContent(prompt);
        const aiMessageRaw = result.response.text().trim();
        console.log(`\n[handleOpenAIResponse] Raw AI Message:\n${aiMessageRaw}\n`);
        let parsedResponse;
        try {
            parsedResponse = JSON.parse(aiMessageRaw);
        } catch (jsonError) {
            parsedResponse = { message: aiMessageRaw, options: [] };
        }
        const aiMessage = parsedResponse.message || aiMessageRaw;
        const options = Array.isArray(parsedResponse.options) ? parsedResponse.options : [];
        return { message: aiMessage, options };
    } catch (error) {
        console.error('Gemini API Error in handleOpenAIResponse:', error.message);
        throw new Error('Error communicating with Gemini.');
    }
}



/**
 * Function to generate summary using OpenAI
 */
async function generateSummary(sessionData) {
    // Incorporate conversation history into the prompt
    const conversationHistory = sessionData.history.map(msg => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`).join('\n');

    const message = `
Please provide a brief summary of the following travel plan and ask the user to confirm:

Conversation History:
${conversationHistory}

- Travel Type: ${sessionData.transportation_mode || 'Not specified'}
- Continent: ${sessionData.continent || 'Not specified'}
- Country: ${sessionData.country || 'Not specified'}
- City: ${sessionData.city || 'Not specified'}
- Transportation: ${sessionData.transportation_mode || 'Not specified'}
- Departure Date: ${sessionData.departure_date || 'Not specified'}
- Return Date: ${sessionData.return_date || 'Not specified'}
- Preferences: ${sessionData.preferences || 'Not specified'}

Ask: "Would you like me to create your itinerary?"

## Response Format:
- Message: [Your response message]
- Options: ["Yes", "No"]
`;

    if (!geminiApiKey) {
        console.error('GEMINI_API_KEY is not set');
        return { message: 'AI service is not configured. Please set GEMINI_API_KEY.', options: ['Yes', 'No'] };
    }
    try {
        const genAI = new GoogleGenerativeAI(geminiApiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
        const result = await model.generateContent(message);
        const aiMessageRaw = result.response.text().trim();

        // Parse the AI's response to extract message and options
        const messageMatch = aiMessageRaw.match(/Message:\s*(.*)/i);
        const optionsMatch = aiMessageRaw.match(/Options:\s*\[(.*)\]/i);

        const aiMessage = messageMatch ? messageMatch[1].trim() : aiMessageRaw;
        let options = null;

        if (optionsMatch && optionsMatch[1]) {
            options = optionsMatch[1].split(',').map(opt => opt.trim().replace(/^"|"$/g, ''));
        }

        return {
            message: aiMessage,
            options: options
        };
    } catch (error) {
        console.error('Gemini API Error in generateSummary:', error.message);
        throw new Error('Error communicating with Gemini.');
    }
}

/**
 * Function to generate itinerary based on session data
 */
async function generateItinerary(data) {
    console.log(`[Session ${data.sessionId || 'Unknown'}] Generating itinerary...`);

    // Fetch activities based on user input
    const activities = await fetchActivities(data.city, data.preferences);
    console.log(`[Session ${data.sessionId || 'Unknown'}] Fetched activities:`, activities);

    // Organize activities by date
    const itineraryActivities = organizeActivitiesByDate(data.departure_date, data.return_date, activities);
    console.log(`[Session ${data.sessionId || 'Unknown'}] Organized activities by date:`, itineraryActivities);

    // Fetch coordinates for the city
    const geocodeData = await fetchGoogleAPI('geocode/json', { address: data.city });
    console.log(`[Session ${data.sessionId || 'Unknown'}] Geocode Data for city:`, geocodeData);

    if (geocodeData.status !== 'OK' || !geocodeData.results || geocodeData.results.length === 0) {
        throw new Error('Failed to geocode city for map coordinates.');
    }

    const location_coordinates = geocodeData.results[0].geometry.location;

    const itinerary = {
        travel_type: data.transportation_mode,
        continent: data.continent,
        country: data.country,
        city: data.city,
        transportation_mode: data.transportation_mode,
        departure_date: data.departure_date,
        return_date: data.return_date,
        preferences: data.preferences,
        description: `Your personalized itinerary for a trip to ${data.city}, ${data.country} from ${data.departure_date} to ${data.return_date}, focusing on ${data.preferences}.`,
        activities: itineraryActivities,
        location_coordinates
    };

    console.log(`[Session ${data.sessionId || 'Unknown'}] Itinerary generated:`, itinerary);
    return itinerary;
}

/**
 * Function to get keywords from preferences, with synonym mapping
 */
function getKeywordsFromPreferences(preferences) {
    if (!preferences || typeof preferences !== 'string') {
        throw new Error('Invalid preferences provided');
    }
    const keywords = [];
    preferences.split(',').forEach(pref => {
        const trimmedPref = pref.trim().toLowerCase();
        const mappedPref = preferenceSynonyms[trimmedPref] || trimmedPref; // Map to synonym or use as is
        if (preferenceKeywords[mappedPref]) {
            keywords.push(...preferenceKeywords[mappedPref]);
        }
    });
    return keywords.join('|'); // Use '|' as separator for multiple keywords
}

/**
 * Function to fetch activities based on location and preferences.
 */
async function fetchActivities(location, preferences) {
    console.log(`[Fetching activities] Location: ${location}, Preferences: ${preferences}`);

    // Use Geocoding API to convert city to coordinates
    const geocodeData = await fetchGoogleAPI('geocode/json', { address: location });

    // Ensure results are not empty
    if (geocodeData.status !== 'OK' || !geocodeData.results || geocodeData.results.length === 0) {
        console.error('Geocoding API error:', geocodeData);
        throw new Error(`Failed to geocode location: ${geocodeData.status} - ${geocodeData.error_message || 'No results found'}`);
    }

    // Extract coordinates from Geocoding API response
    const { lat, lng } = geocodeData.results[0].geometry.location;
    const formattedLocation = `${lat},${lng}`;

    // Get keywords from preferences
    const keywords = getKeywordsFromPreferences(preferences);
    console.log(`[Fetching activities] Derived keywords: ${keywords}`);

    // Use Places API to search for places with the found coordinates
    const placesData = await fetchGoogleAPI('place/nearbysearch/json', {
        location: formattedLocation,
        radius: 10000, // Increased to 10 km
        keyword: keywords,
    });

    console.log(`[Fetching activities] Places API response:`, placesData);

    if (placesData.status !== 'OK' || !placesData.results) {
        console.error('Places API error:', placesData);
        throw new Error(`Failed to fetch places data: ${placesData.status} - ${placesData.error_message || 'No results found'}`);
    }

    return placesData.results;
}

/**
 * Function to organize activities by date.
 */
function organizeActivitiesByDate(startDate, endDate, activities) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const dayCount = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1;
    const itineraryActivities = [];

    for (let i = 0; i < dayCount; i++) {
        const dayActivities = activities.slice(i * 3, (i + 1) * 3); // Assuming 3 activities per day
        const date = new Date(start.getTime() + i * (1000 * 60 * 60 * 24)).toISOString().split('T')[0];
        itineraryActivities.push({
            day: i + 1,
            date: date,
            activities: dayActivities.map(activity => ({
                name: activity.name,
                address: activity.vicinity,
                location: activity.geometry.location,
                place_id: activity.place_id, // Added place_id
                // Add more details as needed
            })),
        });
    }

    return itineraryActivities;
}

/**
 * Function to detect if the user message is a request to generate itinerary directly
 */
function isItineraryRequest(message) {
    const lowerMessage = message.toLowerCase();
    return lowerMessage.includes('create') && lowerMessage.includes('itinerary') ||
        lowerMessage.includes('give') && lowerMessage.includes('itinerary');
}

// Start the server
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
