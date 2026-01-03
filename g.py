# Source - https://stackoverflow.com/q
# Posted by HARSHIL PRAVEEN, modified by community. See post 'Timeline' for change history
# Retrieved 2025-11-23, License - CC BY-SA 4.0

import google.generativeai as genai

genai.configure(api_key="AIzaSyDUyNVxOfZkN7nLOGahgHSkY-OSt3aHxQ0")
model = genai.GenerativeModel("gemini-2.5-flash")

response = model.generate_content("Test prompt")
print(response.text)
