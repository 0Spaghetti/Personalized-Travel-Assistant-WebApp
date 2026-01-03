// public/script.js

// Define the fetchWithRetry function to handle retries
function fetchWithRetry(url, options = {}, retries = 3, delay = 1000) {
    return fetch(url, options).catch((error) => {
        if (retries === 1) throw error;
        return new Promise((resolve) => setTimeout(resolve, delay))
            .then(() => fetchWithRetry(url, options, retries - 1, delay));
    });
}

document.addEventListener('DOMContentLoaded', () => {
    let currentSessionId = null;
    let map; // Google Map instance
    let markers = [];
    let mapInitialized = false;
    let currentOpenMarker = null; // Initialize currentOpenMarker
    let overlay; // OverlayView for projection
    let infoWindow; // InfoWindow instance
    // New variables for route construction
    let selectedMarkers = []; // Array to store selected markers in order
    let routePolyline = null; // Polyline to represent the route
    const MAX_ROUTE_MARKERS = 10; // Optional: Limit the number of markers in a route

    // Initialize a cache object for place details
    const placeDetailsCache = {};

    // Fetch the API key from the server
    fetchWithRetry('/api/key')
        .then(response => {
            if (!response.ok) {
                throw new Error('Failed to fetch API key');
            }
            return response.json();
        })
        .then(data => {
            const apiKey = data.apiKey;

            // Dynamically load Google Maps API script with callback
            const script = document.createElement('script');
            script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places&callback=initMap`;
            script.async = true;
            script.defer = true;
            document.head.appendChild(script);

            script.onerror = () => {
                console.error('Failed to load Google Maps script.');
                updateChatbot('ai', 'Error loading map. Please try again later.');
            };
        })
        .catch(error => {
            console.error('Error fetching API key:', error);
            updateChatbot('ai', 'Error fetching API key.');
        });

    // Define initMap globally to ensure it's accessible by the Maps API
    window.initMap = function () {
        if (mapInitialized) return;
        mapInitialized = true;

        const mapElement = document.getElementById('map');
        if (!mapElement) {
            console.error('Map element not found in the DOM.');
            updateChatbot('ai', 'Map element not found.');
            return;
        }

        // Initialize the map centered at a default location
        map = new google.maps.Map(mapElement, {
            center: { lat: 0, lng: 0 }, // Default center; will be updated
            zoom: 5
        });

        // Initialize the OverlayView for projection
        overlay = new google.maps.OverlayView();
        overlay.onAdd = function () { };
        overlay.draw = function () { };
        overlay.onRemove = function () { };
        overlay.setMap(map);

        // Initialize the InfoWindow (optional)
        infoWindow = new google.maps.InfoWindow();
    };

    // Event listeners
    const chatInput = document.getElementById('chatInput');
    const sendChatButton = document.getElementById('sendChatButton');
    const buttonContainer = document.getElementById('buttonContainer'); // Ensure this is defined before use

    if (sendChatButton && chatInput) {
        sendChatButton.addEventListener('click', () => {
            const message = chatInput.value.trim();
            handleInput(message, 'typed');
        });

        // Add listener for Enter key press
        chatInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                const message = chatInput.value.trim();
                handleInput(message, 'typed');
            }
        });
    } else {
        console.error('Chat elements not found in the DOM.');
    }

    /**
     * Unified function to handle both button clicks and typed inputs
     * @param {string} input - The user input (button text or typed message)
     * @param {string} source - The source of the input ('button' or 'typed')
     */
    function handleInput(input, source) {
        if (!input) {
            alert('Please provide a valid input.');
            return;
        }

        // Display user's input as a user message
        updateChatbot('user', input);

        // Clear input field
        chatInput.value = '';

        // Send the input to the server for processing
        sendMessageToServer(input);
    }

    /**
     * Function to send user message to the server
     * @param {string} message - The user input message
     */
    function sendMessageToServer(message) {
        // Show a loading indicator (optional)
        updateChatbot('ai', 'Processing your request...', true);

        fetchWithRetry('/api/chat', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                message: message,

                sessionId: currentSessionId
            }),
        })
            .then(response => {
                if (!response.ok) {
                    throw new Error('Failed to fetch response from server.');
                }
                return response.json();
            })
            .then(data => {
                // Remove loading indicator
                removeLastMessage('ai', 'Processing your request...');

                currentSessionId = data.sessionId;


                if (data.itinerary) {
                    displayItinerary(data.itinerary); // If itinerary is present, display it
                }

                if (data.options) {
                    renderButtons(data.options); // Render options as buttons
                }

                switch (data.type) {
                    case 'prompt':
                        updateChatbot('ai', data.message);
                        renderButtons(data.options);
                        break;
                    case 'input':
                        updateChatbot('ai', data.message);
                        renderInput(data.inputType);
                        break;
                    case 'summary':
                        updateChatbot('ai', data.message);
                        renderButtons(data.options);
                        break;
                    case 'itinerary':
                        updateChatbot('ai', data.message);
                        displayItinerary(data.itinerary);
                        renderButtons(data.options);
                        break;
                    case 'ai':
                        updateChatbot('ai', data.message);
                        if (data.options) {
                            renderButtons(data.options);
                        }
                        break;
                    case 'error':
                        updateChatbot('ai', data.message);
                        break;
                    default:
                        console.error('Unknown response type:', data.type);
                }
            })
            .catch(error => {
                console.error('Error communicating with server:', error);
                removeLastMessage('ai', 'Processing your request...');
                updateChatbot('ai', 'Sorry, I encountered an error processing your request.');
            });
    }

    /**
     * Function to remove the last message from the chatbot
     * @param {string} sender - 'user' or 'ai'
     * @param {string} message - The message content to remove
     */
    function removeLastMessage(sender, message) {
        const chatWindow = document.getElementById('chatWindow');
        if (!chatWindow) {
            console.error('Chat window element not found in the DOM.');
            return;
        }

        const messages = chatWindow.getElementsByClassName(sender === 'user' ? 'user-message' : 'ai-message');
        for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].textContent === message) {
                chatWindow.removeChild(messages[i]);
                break;
            }
        }
    }

    /**
     * Function to update chatbot window
     * @param {string} sender - 'user' or 'ai'
     * @param {string} message - The message content
     * @param {boolean} isLoading - Indicates if the message is a loading indicator
     */
    function updateChatbot(sender, message, isLoading = false) {
        const chatWindow = document.getElementById('chatWindow');
        if (!chatWindow) {
            console.error('Chat window element not found in the DOM.');
            return;
        }

        const messageElement = document.createElement('div');
        messageElement.className = sender === 'user' ? 'user-message' : 'ai-message';

        if (isLoading) {
            messageElement.innerHTML = `<span class="loading">🔄 ${message}</span>`;
        } else {
            messageElement.innerHTML = formatMessage(message);
        }

        // Use a document fragment to minimize reflows
        const fragment = document.createDocumentFragment();
        fragment.appendChild(messageElement);
        chatWindow.appendChild(fragment);

        chatWindow.scrollTop = chatWindow.scrollHeight;
    }

    /**
     * Function to format messages with Markdown-like syntax
     * Converts **text** to bold in HTML
     * @param {string} message - The message content
     * @returns {string} - Formatted HTML string
     */
    function formatMessage(message) {
        // Simple implementation to handle bold text
        return message.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
    }

    /**
     * Function to render prompt buttons
     * @param {Array} buttons - Array of button labels
     */
    function renderButtons(buttons) {
        const buttonContainer = document.getElementById('buttonContainer');
        if (!buttonContainer) {
            console.error('Button container not found in the DOM.');
            return;
        }

        buttonContainer.innerHTML = ''; // Clear previous buttons
        buttons.forEach(buttonText => {
            const button = document.createElement('button');
            button.className = 'chat-button'; // Use the correct class name as per your CSS
            button.textContent = buttonText;
            button.addEventListener('click', () => {
                handleInput(buttonText, 'button');
            });
            buttonContainer.appendChild(button);
        });
    }
    

    /**
     * Function to render a date picker
     * @param {string} inputType - The type of input ('date' in this case)
     */
    function renderInput(inputType) {
        const buttonContainer = document.getElementById('buttonContainer');
        if (!buttonContainer) {
            console.error('Button container not found in the DOM.');
            return;
        }

        buttonContainer.innerHTML = ''; // Clear previous buttons

        if (inputType === 'date') {
            const input = document.createElement('input');
            input.type = 'date';
            input.id = `date-input`;

            const submitButton = document.createElement('button');
            submitButton.textContent = 'Submit';
            submitButton.addEventListener('click', () => {
                const dateValue = input.value;
                if (!dateValue) {
                    alert('Please select a date.');
                    return;
                }
                handleInput(dateValue, 'typed');
            });

            buttonContainer.appendChild(input);
            buttonContainer.appendChild(submitButton);
        }
        // Implement other input types if needed
    }

    /**
     * Enhanced function to display the personalized itinerary.
     * Includes enriched details like ratings, photos, opening hours, and weather information.
     * @param {Object} itinerary - The generated itinerary data
     */
    function displayItinerary(itinerary) {
    const itinerarySection = document.getElementById('itinerary');
    if (!itinerarySection) {
        console.error('Itinerary section not found in the DOM.');
        return;
    }

    itinerarySection.innerHTML = ''; // Clear previous content

    // Add title and description
    const title = document.createElement('h2');
    title.textContent = 'Your Personalized Itinerary';
    itinerarySection.appendChild(title);

    const description = document.createElement('p');
    description.innerHTML = `<strong>${itinerary.description}</strong>`;
    itinerarySection.appendChild(description);

    // Create a container for all days
    const daysContainer = document.createElement('div');
    daysContainer.className = 'days-container';

    // Use the city field from itinerary directly
    let cityName = itinerary.city || 'Unknown';
    console.log(`Determined city name for weather: ${cityName}`);

    // Initialize an array to hold promises for fetching place details
    const placeDetailsPromises = [];

    // Create day elements first
    itinerary.activities.forEach(dayPlan => {
        const dayElement = document.createElement('div');
        dayElement.className = 'itinerary-day';

        // Day header
        const dayHeader = document.createElement('h3');
        dayHeader.textContent = `Day ${dayPlan.day} - ${dayPlan.date}`;
        dayElement.appendChild(dayHeader);

        // Container for activities
        const activitiesContainer = document.createElement('div');
        activitiesContainer.className = 'activities-container';

        // Check if the day has activities
        if (dayPlan.activities && dayPlan.activities.length > 0) {
            dayPlan.activities.forEach(activity => {
                // Create a placeholder for activity details
                const activityCard = document.createElement('div');
                activityCard.className = 'activity-card';

                // Placeholder content while fetching details
                activityCard.innerHTML = `
                    <p>Loading details for ${activity.name}...</p>
                `;

                activitiesContainer.appendChild(activityCard);

                // Fetch place details and update the activity card
                const promise = fetchPlaceDetails(activity.place_id)
                    .then(place => {
                        // Populate the activity card with detailed information
                        activityCard.innerHTML = generateActivityHTML(place);
                        // Add marker to the map
                        addMarkerByCoordinates(place.geometry.location, place.name, place.place_id);
                    })
                    .catch(error => {
                        console.error(`Error fetching details for place_id ${activity.place_id}:`, error);
                        activityCard.innerHTML = `
                            <p>Error loading details for ${activity.name}.</p>
                        `;
                    });

                placeDetailsPromises.push(promise);
            });
        } else {
            const noActivityMessage = document.createElement('p');
            noActivityMessage.textContent = 'No activities planned for this day.';
            dayElement.appendChild(noActivityMessage);
        }

        dayElement.appendChild(activitiesContainer);
        daysContainer.appendChild(dayElement);
    });

    // Fetch weather data and add it to the first day
    if (cityName !== 'Unknown') {
        fetchWeatherData(cityName)
            .then(weatherData => {
                // Create weather card
                const weatherCard = createWeatherCard(weatherData);
                
                // Get the first day element
                const firstDay = daysContainer.querySelector('.itinerary-day');
                if (firstDay) {
                    // Insert weather card at the beginning of the first day
                    firstDay.insertBefore(weatherCard, firstDay.firstChild);
                }
                console.log('Weather card appended to first day.');
            })
            .catch(error => {
                console.error('Error fetching weather data:', error);
                const weatherError = document.createElement('p');
                weatherError.textContent = 'Unable to fetch weather data at this time.';
                const firstDay = daysContainer.querySelector('.itinerary-day');
                if (firstDay) {
                    firstDay.insertBefore(weatherError, firstDay.firstChild);
                }
            });
    } else {
        // Inform the user that the city name couldn't be determined
        const cityError = document.createElement('p');
        cityError.textContent = 'Unable to determine the city for weather information.';
        const firstDay = daysContainer.querySelector('.itinerary-day');
        if (firstDay) {
            firstDay.insertBefore(cityError, firstDay.firstChild);
        }
    }

    // Append the days container to the itinerary section
    itinerarySection.appendChild(daysContainer);

    // Wait for all place details to be fetched before proceeding
    Promise.all(placeDetailsPromises)
        .then(() => {
            console.log('All place details fetched and itinerary updated.');
        })
        .catch(error => {
            console.error('Error fetching some place details:', error);
        });
}

    /**
     * Fetch detailed information for a place using its place_id.
     * Utilizes caching to optimize performance.
     * @param {string} placeId - The Google Place ID
     * @returns {Promise<Object>} - A promise that resolves to the place details
     */
    function fetchPlaceDetails(placeId) {
        return new Promise((resolve, reject) => {
            if (placeDetailsCache[placeId]) {
                resolve(placeDetailsCache[placeId]);
                return;
            }

            if (!map) {
                reject(new Error('Map is not initialized.'));
                return;
            }

            const service = new google.maps.places.PlacesService(map);
            const request = {
                placeId: placeId,
                fields: [
                    'place_id',
                    'name',
                    'rating',
                    'user_ratings_total',
                    'price_level',
                    'formatted_address',
                    'geometry',
                    'photos',
                    'reviews',
                    'address_components', // Added to get city information
                    'opening_hours',
                    'url',
                    'website',
                    'types',
                    'formatted_phone_number',
                    'international_phone_number',
                    // Add other fields as needed
                ]
            };

            service.getDetails(request, (place, status) => {
                if (status === google.maps.places.PlacesServiceStatus.OK) {
                    placeDetailsCache[placeId] = place; // Cache the result
                    resolve(place);
                } else {
                    reject(new Error('PlacesService failed due to: ' + status));
                }
            });
        });
    }

    /**
     * Generate HTML content for an activity card using place details.
     * @param {Object} place - The place details object from Google Places API
     * @returns {string} - HTML string for the activity card
     */
    function generateActivityHTML(place) {
        // Extract a small comment from reviews if available
        let smallComment = 'N/A';
        if (place.reviews && place.reviews.length > 0) {
            smallComment = place.reviews[0].text;
            // Optionally, limit the length of the comment
            if (smallComment.length > 100) {
                smallComment = smallComment.substring(0, 100) + '...';
            }
        }

        // Determine entry fees from price_level or specific fields
        let entryFees = 'N/A';
        if (place.price_level !== undefined) {
            // price_level ranges from 0 (free) to 4 (very expensive)
            const priceMap = {
                0: 'Free',
                1: '$',
                2: '$$',
                3: '$$$',
                4: '$$$$'
            };
            entryFees = priceMap[place.price_level] || 'N/A';
        }

        // Format opening hours
        const openingHours = place.opening_hours ? formatOpeningHours(place.opening_hours.weekday_text) : 'N/A';

        // Generate HTML
        return `
            ${place.photos ? `<img src="${place.photos[0].getUrl({ maxWidth: 300, maxHeight: 200 })}" alt="${place.name}" class="activity-photo"/>` : ''}
            <div class="activity-details">
                <h3 class="activity-name">${place.name || 'N/A'}</h3>
                <p><strong>Rating:</strong> ${place.rating || 'N/A'} (${place.user_ratings_total || 0} reviews)</p>
                <p><strong>Description:</strong> ${place.types ? place.types.join(', ') : 'N/A'}</p>
                <p><strong>Comment:</strong> ${smallComment}</p>
                <p><strong>Entry Fees:</strong> ${entryFees}</p>
                <p><strong>Address:</strong> ${place.formatted_address || 'N/A'}</p>
                <p><strong>Opening Hours:</strong><br>${openingHours}</p>
                ${place.website ? `<p><strong>Website:</strong> <a href="${place.website}" target="_blank">${place.website}</a></p>` : ''}
                ${place.formatted_phone_number ? `<p><strong>Phone:</strong> ${place.formatted_phone_number}</p>` : ''}
            </div>
        `;
    }

    /**
     * Function to format opening hours for display.
     * @param {Array} weekdayText - Array of strings representing opening hours per day.
     * @returns {string} - Formatted opening hours.
     */
    function formatOpeningHours(weekdayText) {
        if (!Array.isArray(weekdayText)) return 'N/A';
        return weekdayText.map(day => `${day}`).join('<br>');
    }

    /**
     * Function to center the map on a specific location and open its info window.
     * @param {Object} location - { lat: number, lng: number }
     * @param {string} title - Title of the marker
     */
    function centerMapOnLocation(location, title) {
        if (!map) {
            console.error('Map is not initialized.');
            updateChatbot('ai', 'Map is not ready yet.');
            return;
        }

        map.setCenter(location);
        map.setZoom(14);

        // Find the marker corresponding to the location
        const marker = markers.find(m => m.getPosition().lat() === location.lat && m.getPosition().lng() === location.lng);
        if (marker) {
            if (currentOpenMarker) {
                currentOpenMarker.setAnimation(null);
            }
            currentOpenMarker = marker;
            marker.setAnimation(google.maps.Animation.BOUNCE);
            map.panTo(marker.getPosition());

            // Open InfoWindow
            infoWindow.setContent(`<strong>${title}</strong>`);
            infoWindow.open(map, marker);
        }
    }

    /**
     * Function to add a marker to the map by coordinates
     * @param {google.maps.LatLng} location - The geographical coordinates
     * @param {string} title - Title of the marker
     * @param {string} placeId - Google Place ID
     */
    function addMarkerByCoordinates(location, title, placeId) {
        if (!mapInitialized || !map) {
            console.error('Map is not initialized.');
            updateChatbot('ai', 'Map is not ready yet.');
            return;
        }

        const marker = new google.maps.Marker({
            position: location,
            map: map,
            title: title,
            icon: 'http://maps.google.com/mapfiles/ms/icons/red-dot.png',
        });

        // Store placeId with the marker
        marker.placeId = placeId;

        markers.push(marker);

        // Optionally, adjust the map bounds to include all markers
        const bounds = new google.maps.LatLngBounds();
        markers.forEach(marker => bounds.extend(marker.getPosition()));
        map.fitBounds(bounds);

        // Add right-click listener to the marker
        marker.addListener('rightclick', (e) => {
            handleMarkerRightClick(marker, e);
        });

        // Add click listener for selection
        marker.addListener('click', () => {
            handleMarkerSelection(marker);
        });

        // Add double-click listener to remove the entire route
        marker.addListener('dblclick', () => {
            resetRoute();
        });
    }

    /**
     * Function to handle marker selection and route construction
     * @param {google.maps.Marker} marker - The marker that was clicked
     */
    function handleMarkerSelection(marker) {
        // Check if the marker is already selected
        const markerIndex = selectedMarkers.indexOf(marker);
        if (markerIndex > -1) {
            // Marker is already selected, deselect it
            selectedMarkers.splice(markerIndex, 1);
            marker.setIcon('http://maps.google.com/mapfiles/ms/icons/red-dot.png'); // Reset to red marker
        } else {
            // Optional: Limit the number of markers in a route
            if (selectedMarkers.length >= MAX_ROUTE_MARKERS) {
                alert(`You can select up to ${MAX_ROUTE_MARKERS} markers for your route.`);
                return;
            }

            // Add marker to the selectedMarkers array
            selectedMarkers.push(marker);

            // Update marker appearance to indicate selection
            marker.setIcon('http://maps.google.com/mapfiles/ms/icons/green-dot.png'); // Change marker color to green
        }

        // Draw or update the route polyline
        updateRoutePolyline();
    }

    /**
     * Function to draw or update the route polyline based on selected markers
     */
    function updateRoutePolyline() {
        if (selectedMarkers.length < 2) {
            // Not enough markers to draw a route
            if (routePolyline) {
                routePolyline.setMap(null);
                routePolyline = null;
            }
            return;
        }

        // Extract the path from selected markers
        const path = selectedMarkers.map(marker => marker.getPosition());

        if (routePolyline) {
            // Update existing polyline
            routePolyline.setPath(path);
        } else {
            // Create a new polyline
            routePolyline = new google.maps.Polyline({
                path: path,
                geodesic: true,
                strokeColor: '#FF0000',
                strokeOpacity: 1.0,
                strokeWeight: 2,
            });
            routePolyline.setMap(map);
        }

        // Optionally, adjust map bounds to include the polyline
        const bounds = new google.maps.LatLngBounds();
        path.forEach(latlng => bounds.extend(latlng));
        map.fitBounds(bounds);
    }

    /**
     * Function to reset the current route
     */
    function resetRoute() {
        // Reset selectedMarkers array
        selectedMarkers.forEach(marker => {
            // Reset marker appearance
            marker.setIcon('http://maps.google.com/mapfiles/ms/icons/red-dot.png'); // Default marker icon
        });
        selectedMarkers = [];

        // Remove the polyline from the map
        if (routePolyline) {
            routePolyline.setMap(null);
            routePolyline = null;
        }
        // Close any open custom card
        closeCard();

        alert('Route has been reset.');
    }

    const resetRouteButton = document.getElementById('resetRouteButton');
    if (resetRouteButton) {
        resetRouteButton.addEventListener('click', () => {
            resetRoute();
        });
    } else {
        console.error('Reset Route button not found in the DOM.');
    }

    /**
     * Function to handle the right-click event on a marker to display the custom card.
     * @param {google.maps.Marker} marker - The marker that was right-clicked
     * @param {google.maps.MouseEvent} event - The mouse event
     */
    function handleMarkerRightClick(marker, event) {
        fetchPlaceDetails(marker.placeId)
            .then(place => {
                const latLng = event.latLng;
                showCard(place, marker, latLng);
            })
            .catch(error => {
                console.error('Error fetching place details:', error);
            });
    }

    /**
     * Function to show the custom card near the clicked marker
     * @param {Object} place - Place details from Google Places API
     * @param {google.maps.Marker} marker - The marker that was clicked
     * @param {google.maps.LatLng} latLng - The geographical coordinates for positioning the card
     */
    function showCard(place, marker, latLng) {
        if (!place.place_id) {
            console.warn('Invalid placeId. Card will not be displayed.');
            return;
        }

        // Close any existing open card
        if (currentOpenMarker && currentOpenMarker !== marker) {
            closeCard();
        }

        currentOpenMarker = marker;

        // Create or select the custom card element
        let customCard = document.getElementById('custom-card');
        if (!customCard) {
            customCard = document.createElement('div');
            customCard.id = 'custom-card';
            customCard.className = 'custom-card hidden';
            document.body.appendChild(customCard);
            console.log('Custom card created and added to DOM');
        } else {
            console.log('Custom card already exists in the DOM');
        }

        // Extract a small comment from reviews if available
        let smallComment = 'N/A';
        if (place.reviews && place.reviews.length > 0) {
            smallComment = place.reviews[0].text;
            // Optionally, limit the length of the comment
            if (smallComment.length > 100) {
                smallComment = smallComment.substring(0, 100) + '...';
            }
        }

        // Determine entry fees from price_level or specific fields
        let entryFees = 'N/A';
        if (place.price_level !== undefined) {
            // price_level ranges from 0 (free) to 4 (very expensive)
            const priceMap = {
                0: 'Free',
                1: '$',
                2: '$$',
                3: '$$$',
                4: '$$$$'
            };
            entryFees = priceMap[place.price_level] || 'N/A';
        }

        // Populate the card with place details
        customCard.innerHTML = `
            <span class="close-btn" onclick="closeCard()">×</span>
            ${place.photos ? `<img src="${place.photos[0].getUrl({ maxWidth: 300, maxHeight: 200 })}" alt="${place.name}" />` : ''}
            <div class="card-body">
                <h3 class="card-title">${place.name || 'N/A'}</h3>
                <p class="card-text"><strong>Rating:</strong> ${place.rating || 'N/A'} (${place.user_ratings_total || 0} reviews)</p>
                <p class="card-text"><strong>Comment:</strong> ${smallComment}</p>
                <p class="card-text"><strong>Entry Fees:</strong> ${entryFees}</p>
                <p class="card-text"><strong>Address:</strong> ${place.formatted_address || 'N/A'}</p>
            </div>
        `;

        // Position the card within the map frame
        positionCard(customCard, latLng);

        // Show the card
        customCard.classList.remove('hidden');
        customCard.classList.add('visible');

        // Add event listener to stop map click event when clicking the card
        customCard.addEventListener('click', (e) => {
            e.stopPropagation();
        });

        // Close the card when clicking outside
        if (map._clickListener) {
            google.maps.event.removeListener(map._clickListener);
        }

        map._clickListener = map.addListener('click', () => {
            closeCard();
        });
    }

    /**
     * Function to position the custom card within the map frame based on latLng
     * @param {HTMLElement} card - The custom card element
     * @param {google.maps.LatLng} latLng - The geographical coordinates where the card should appear
     */
    function positionCard(card, latLng) {
        const projection = overlay.getProjection();
        if (!projection) {
            console.error('Projection not available.');
            return;
        }

        const point = projection.fromLatLngToContainerPixel(latLng);
        const mapDiv = document.getElementById('map');
        const mapRect = mapDiv.getBoundingClientRect();

        // Calculate the absolute position on the page
        const cardWidth = card.offsetWidth || 300;
        const cardHeight = card.offsetHeight || 250;

        let cardX = mapRect.left + point.x;
        let cardY = mapRect.top + point.y - cardHeight - 10; // 10px offset above the marker

        // Boundary checks to keep the card within the map frame
        if (cardX + cardWidth > mapRect.right) {
            cardX = mapRect.right - cardWidth - 10; // 10px padding
        }
        if (cardX < mapRect.left) {
            cardX = mapRect.left + 10; // 10px padding
        }
        if (cardY < mapRect.top) {
            cardY = mapRect.top + 10; // 10px padding
        }
        if (cardY + cardHeight > mapRect.bottom) {
            cardY = mapRect.bottom - cardHeight - 10; // 10px padding
        }

        // Set the card's position
        card.style.left = `${cardX}px`;
        card.style.top = `${cardY}px`;
        card.style.position = 'absolute';
    }

    /**
     * Function to convert price_level to dollar signs
     * @param {number} level - Price level from Google Places API
     * @returns {string} - Dollar signs representing price
     */
    function priceLevel(level) {
        if (level === undefined || level === null) return 'N/A';
        return '$'.repeat(level);
    }

    /**
     * Function to close the custom card
     */
    function closeCard() {
        const customCard = document.getElementById('custom-card');
        if (customCard) {
            customCard.classList.add('hidden');
            customCard.classList.remove('visible');
            currentOpenMarker = null;
        }
    }

    // Close the card when pressing the Escape key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeCard();
        }
    });

    // Optional: Close the card when clicking outside of it
    document.addEventListener('click', (event) => {
        const customCard = document.getElementById('custom-card');
        const mapDiv = document.getElementById('map');
        if (customCard && !customCard.contains(event.target) && !mapDiv.contains(event.target)) {
            closeCard();
        }
    });

    // Expose closeCard to the global scope to allow onclick in the card
    window.closeCard = closeCard;

    /**
     * Extracts the city name from the address components.
     * @param {Array} addressComponents - Array of address components from Places API
     * @returns {string} - The city name or 'Unknown' if not found
     */
    function getCityName(addressComponents) {
        if (!addressComponents || !Array.isArray(addressComponents)) return 'Unknown';

        for (const component of addressComponents) {
            if (component.types.includes('locality')) {
                return component.long_name;
            }
        }

        // Fallback to administrative_area_level_1 if locality is not found
        for (const component of addressComponents) {
            if (component.types.includes('administrative_area_level_1')) {
                return component.long_name;
            }
        }

        return 'Unknown';
    }

    /**
     * Fetches weather data for a specified city using OpenWeatherMap API.
     * @param {string} cityName - The name of the city
     * @returns {Promise<Object>} - A promise that resolves to the weather data
     */
    function fetchWeatherData(cityName) {
        const apiKey = '03fafdff639db4561be063d09e638388'; // Replace with your actual API key
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(cityName)}&appid=${apiKey}&units=metric`;
        console.log(`Fetching weather data for: ${cityName}`);
        return fetchWithRetry(url)
            .then(response => {
                if (!response.ok) {
                    throw new Error('Failed to fetch weather data.');
                }
                return response.json();
            })
            .then(data => {
                // Parse and return relevant weather information
                return {
                    city: data.name,
                    temperature: data.main.temp,
                    weatherDescription: data.weather[0].description,
                    weatherIcon: `https://openweathermap.org/img/wn/${data.weather[0].icon}@2x.png`,
                    windSpeed: data.wind.speed,
                    windDirection: data.wind.deg,
                    humidity: data.main.humidity,
                    maxTemp: data.main.temp_max,
                    minTemp: data.main.temp_min,
                    feelsLike: data.main.feels_like,
                    seaLevel: data.main.sea_level || 'N/A',
                    visibility: data.visibility ? (data.visibility / 1000).toFixed(1) : 'N/A', // Convert meters to kilometers
                };
            });

    }

    /**
     * Create the weather card HTML structure and populate it with data
     * @param {Object} weatherData - Weather information from the API
     * @returns {HTMLElement} - A weather card element
     */
    function createWeatherCard(weatherData) {
        const weatherCard = document.createElement('div');
        weatherCard.className = 'weather-container';
        weatherCard.style.backgroundColor = 'rgba(255, 255, 255, 0.9)'; // Temporarily add background color
        console.log('Creating weather card with data:', weatherData); // Log the weather data used to create the card

        weatherCard.innerHTML = `
        <section class="weather-card">
            <h2>Weather in ${weatherData.city}</h2>
            <div class="weather-info">
                <div class="weather-icon">
                    <img src="${weatherData.weatherIcon}" alt="${weatherData.weatherDescription}">
                </div>
                <div class="weather-temperature">
                    <span class="temp">${weatherData.temperature}°C</span>
                    <p>${weatherData.weatherDescription.charAt(0).toUpperCase() + weatherData.weatherDescription.slice(1)}</p>
                </div>
            </div>
        </section>

        <section class="weather-card wind-info">
            <div class="wind-speed">
                <i class="wind-icon">💨</i>
                <p>Wind Speed: ${weatherData.windSpeed} m/s</p>
            </div>
            <div class="wind-direction">
                <i class="direction-icon">🧭</i>
                <p>Wind Direction: ${weatherData.windDirection}°</p>
            </div>
        </section>

        <section class="weather-card humidity-info">
            <p><i class="humidity-icon">💧</i> Humidity: ${weatherData.humidity}%</p>
            <p><i class="max-temp-icon">🔼</i> Max Temperature: ${weatherData.maxTemp}°C</p>
            <p><i class="min-temp-icon">🔽</i> Min Temperature: ${weatherData.minTemp}°C</p>
            <p><i class="feels-like-icon">😌</i> Feels Like: ${weatherData.feelsLike}°C</p>
            <p><i class="sea-level-icon">🌊</i> Sea Level: ${weatherData.seaLevel} hPa</p>
        </section>

        <section class="weather-card visibility-info">
            <p>Visibility</p>
            <div class="visibility-bar">
                <span>${weatherData.visibility} km</span>
                <i class="eye-icon">👁️</i>
            </div>
        </section>
        `;
        console.log('Weather card created:', weatherCard); // Log the created weather card

        return weatherCard;
    }
});
